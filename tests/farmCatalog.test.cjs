const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const catalog = { farms: [{ id: 'farm-1', title: 'Farm One' }], otherContent: { keep: true } };

function backend() {
  const routes = new Map();
  const calls = [];
  const users = { admin: { roles: ['admin'] }, member: { roles: ['member'] }, inactive: { roles: ['admin'], isActive: false } };
  const state = { failStorage: false };
  const router = {};
  for (const method of ['put', 'post', 'delete']) {
    router[method] = (url, ...handlers) => routes.set(`${method} ${url}`, handlers.at(-1));
  }
  const source = fs.readFileSync(path.join(root, 'docs/backend/Backend Str/Main/routes/awsRoutes.js'), 'utf8');
  vm.runInNewContext(source, {
    module: { exports: {} }, Buffer, console: { log() {}, error() {} },
    require: name => {
      if (name === 'express') return { Router: () => router };
      if (name === 'multer') return () => ({ single: () => null, array: () => null });
      if (name === 'uuid') return { v4: () => 'test-id' };
      if (['./internalEmailTemplate', './customerEmailTemplate', './sampleAdmin', './eventParticipation'].includes(name)) {
        return require(path.join(root, 'docs/backend/Backend Str/Main/routes', name));
      }
      if (name === '../config/awsConfig') return { s3: { putObject: params => ({ promise: async () => {
        calls.push(params);
        if (state.failStorage) throw new Error('S3 unavailable');
      } }) }, ses: {} };
      if (name === 'firebase-admin') return {
        auth: () => ({ verifyIdToken: async (token, checkRevoked) => {
          assert.equal(checkRevoked, true);
          if (!users[token] && token !== 'missing') throw new Error('Invalid token');
          return { uid: token };
        } }),
        firestore: () => ({ collection: name => {
          assert.equal(name, 'users');
          return { doc: uid => ({ get: async () => ({ exists: !!users[uid], data: () => users[uid] }) }) };
        } }),
      };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return { calls, state, routes, request: async (body = { fileContent: JSON.stringify(catalog) }, token = 'admin') => {
    let status = 200;
    let result;
    const res = { status: code => { status = code; return res; }, send: body => { result = body; }, json: body => { result = body; } };
    await routes.get('put /uploadfarms')({ headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status, body: result };
  } };
}

test('farm route saves JSON to the fixed existing catalog and preserves other content', async () => {
  const api = backend();
  assert.equal((await api.request()).status, 200);
  assert.equal(api.calls.length, 1);
  const saved = api.calls[0];
  assert.equal(saved.Bucket, 'caribbeangoods-content-s3');
  assert.equal(saved.Key, 'file1.json');
  assert.equal(saved.ContentType, 'application/json');
  assert.equal(saved.CacheControl, 'no-cache');
  assert.deepEqual(JSON.parse(saved.Body), catalog);
  assert.ok(api.routes.has('put /upload'));
  assert.ok(api.routes.has('post /uploadimages'));
  assert.ok(api.routes.has('delete /deleteimages'));
});

test('clients cannot select another file or folder', async () => {
  const api = backend();
  await api.request({ fileName: 'contracts/other.json', fileContent: JSON.stringify(catalog) });
  assert.equal(api.calls[0].Key, 'file1.json');
});

test('unauthenticated, non-admin, inactive and missing users cannot write', async () => {
  for (const [token, expected] of [[null, 401], ['invalid', 401], ['member', 403], ['inactive', 403], ['missing', 403]]) {
    const api = backend();
    assert.equal((await api.request(undefined, token)).status, expected);
    assert.equal(api.calls.length, 0);
  }
});

test('invalid JSON and missing farms are rejected before reaching S3', async () => {
  for (const body of [{}, { fileContent: '{' }, { fileContent: 'null' }, { fileContent: '{}' }, { fileContent: '{"farms":{}}' }]) {
    const api = backend();
    assert.equal((await api.request(body)).status, 400);
    assert.equal(api.calls.length, 0);
  }
});

test('an empty farm list is supported and storage failures do not report success', async () => {
  const api = backend();
  assert.equal((await api.request({ fileContent: '{"farms":[]}' })).status, 200);
  api.state.failStorage = true;
  assert.equal((await api.request()).status, 500);
});

function frontend(user, fetch) {
  const source = fs.readFileSync(path.join(root, 'src/utils/farmCatalog.ts'), 'utf8');
  const replaceEnvironment = context => node => ts.visitNode(node, function visit(node) {
    if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      ts.isMetaProperty(node.expression.expression) && node.name.text === 'VITE_FULL_ENDPOINT') {
      return ts.factory.createStringLiteral('https://backend.example.test');
    }
    return ts.visitEachChild(node, visit, context);
  });
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    transformers: { before: [replaceEnvironment] },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, fetch,
    require: name => {
      assert.equal(name, '../firebase/firebase');
      return { auth: { currentUser: user } };
    },
  });
  return module.exports.saveFarmCatalog;
}

test('frontend sends an authenticated request to the new route, never the contracts route', async () => {
  const calls = [];
  const save = frontend({ getIdToken: async () => 'admin-token' }, async (...args) => {
    calls.push(args); return { ok: true };
  });
  await save(catalog);
  assert.equal(calls[0][0], 'https://backend.example.test/resourcelibray/uploadfarms');
  assert.equal(calls[0][1].method, 'PUT');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer admin-token');
  assert.deepEqual(JSON.parse(JSON.parse(calls[0][1].body).fileContent), catalog);
});

test('frontend reports missing session, undeployed route and server failures', async () => {
  await assert.rejects(frontend(null, () => { throw new Error('Must not fetch'); })(catalog), /Please sign in/);
  for (const [status, message] of [[404, /Update the backend/], [500, /Storage failed/]]) {
    const save = frontend({ getIdToken: async () => 'token' }, async () => ({ ok: false, status, text: async () => 'Storage failed' }));
    await assert.rejects(save(catalog), message);
  }
});
