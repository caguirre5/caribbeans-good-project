const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function setup(responses, signedIn = true) {
  const calls = [];
  const source = fs.readFileSync(path.join(__dirname, '../src/utils/bulkEmail.ts'), 'utf8');
  const environment = context => node => ts.visitNode(node, function visit(node) {
    if (ts.isPropertyAccessExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
      ts.isMetaProperty(node.expression.expression) && node.name.text === 'VITE_FULL_ENDPOINT') {
      return ts.factory.createStringLiteral('https://backend.example.test');
    }
    return ts.visitEachChild(node, visit, context);
  });
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    transformers: { before: [environment] },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, AbortController, Date,
    window: { setTimeout: (callback, delay) => setTimeout(callback, delay <= 2000 ? 0 : delay), clearTimeout },
    require: name => {
      assert.equal(name, 'firebase/auth');
      return { getAuth: () => ({ currentUser: signedIn ? { getIdToken: async () => 'admin-token' } : null }) };
    },
    fetch: async (url, options) => {
      calls.push({ url, options, body: JSON.parse(options.body) });
      const next = responses.shift();
      if (next instanceof Error) throw next;
      assert.ok(next, 'Unexpected email request');
      return { ok: next.ok !== false, status: next.status || 200, json: async () => next.body };
    },
  });
  return { ...module.exports, calls };
}

const job = overrides => ({ version: 2, id: 'job-1', pending: 0, sending: 0, busy: false,
  sent: 2, failed: 0, unknown: 0, skipped: 0, eligibleEmails: 2, ...overrides });

test('starting a send performs a safe protocol check before submitting message content', async () => {
  const api = setup([{ body: { version: 2 } }, { body: job() }]);
  await api.startBulkEmail({ jobId: 'job-1', subject: 'Hello', html: '<p>Hello</p>', purpose: 'event_reminder', eventId: 'event-1' });
  assert.equal(api.calls[0].body.action, 'info');
  assert.equal(api.calls[0].body.subject, undefined);
  assert.equal(api.calls[1].body.action, 'start');
  assert.equal(api.calls[1].options.headers.Authorization, 'Bearer admin-token');
});

test('older backends and missing sessions receive no message to send', async () => {
  const old = setup([{ ok: false, status: 400, body: {} }]);
  await assert.rejects(old.startBulkEmail({ subject: 'Hello', html: 'Hello' }), /update the backend/);
  assert.equal(old.calls.length, 1);
  assert.equal(old.calls[0].body.html, undefined);
  const anonymous = setup([], false);
  await assert.rejects(anonymous.bulkEmailRequest({ action: 'list' }), /sign in/);
  assert.equal(anonymous.calls.length, 0);
});

test('processing continues the same saved send and reports each batch', async () => {
  const api = setup([{ body: job({ pending: 1, sent: 1 }) }, { body: job() }]);
  const updates = [];
  const result = await api.runBulkEmailJob('job-1', false, new AbortController().signal, update => updates.push(update));
  assert.equal(result.sent, 2);
  assert.equal(updates.length, 2);
  assert.deepEqual(api.calls.map(call => call.body.jobId), ['job-1', 'job-1']);
  assert.deepEqual(api.calls.map(call => call.body.action), ['process', 'process']);
});

test('a busy lease does not consume the explicit request to retry rejected recipients', async () => {
  const api = setup([{ body: job({ failed: 1, busy: true }) }, { body: job() }]);
  await api.runBulkEmailJob('job-1', true, new AbortController().signal, () => {});
  assert.deepEqual(api.calls.map(call => call.body.action), ['retry', 'retry']);
});

test('network failures do not automatically start or retry another send', async () => {
  const api = setup([new Error('Network unavailable')]);
  await assert.rejects(api.runBulkEmailJob('job-1', false, new AbortController().signal, () => {}), /Network unavailable/);
  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0].body.action, 'process');
});

test('completion requires accepted requests and distinguishes rejected, uncertain and empty audiences', () => {
  const api = setup([]);
  assert.equal(api.bulkEmailSucceeded(job()), true);
  for (const override of [{ pending: 1 }, { sending: 1 }, { failed: 1 }, { unknown: 1 }, { sent: 0, eligibleEmails: 0 }]) {
    assert.equal(api.bulkEmailSucceeded(job(override)), false);
  }
  assert.match(api.bulkEmailProblem(job({ unknown: 1 })), /will not be retried/);
  assert.match(api.bulkEmailProblem(job({ failed: 1 })), /rejected/);
});

test('event publication no longer treats an HTTP success as proof of a complete send', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/pages/Portal/AdminSection/EventsManager.tsx'), 'utf8');
  assert.match(source, /bulkEmailSucceeded\(result\)/);
  assert.match(source, /`publish_\$\{publishFor\.id\}`/);
  assert.doesNotMatch(source, /<BulkEmailHistory/);
  assert.match(source, /await finishEventPublication\(result\)/);
  assert.match(source, /controller\.signal, setBulkResult/);
});

test('a completed event send can finish publication from Broadcasts without a second send or reopening a cancelled event', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/utils/eventPublication.ts'), 'utf8');
  const broadcasts = fs.readFileSync(path.join(__dirname, '../src/pages/Portal/AdminSection/BroadcastsManager.tsx'), 'utf8');
  assert.match(broadcasts, /await finishEventPublication\(completed\)/);
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  const updates = [];
  let status = 'draft';
  vm.runInNewContext(compiled, { exports: module.exports, require: name => {
    if (name === './bulkEmail') return setup([]);
    assert.equal(name, 'firebase/firestore');
    return {
      getFirestore: () => ({}), doc: (_, collection, id) => `${collection}/${id}`, serverTimestamp: () => 'server-time',
      runTransaction: (_, execute) => execute({
        get: async () => ({ exists: () => true, data: () => ({ status }) }),
        update: (ref, fields) => { updates.push([ref, fields.status]); status = fields.status; },
      }),
    };
  } });
  const { finishEventPublication } = module.exports;
  const completed = job({ purpose: 'event_publish', eventId: 'event-1' });
  assert.equal(await finishEventPublication({ ...completed, failed: 1 }), false);
  assert.equal(await finishEventPublication({ ...completed, purpose: 'event_reminder' }), false);
  await finishEventPublication(completed);
  await finishEventPublication(completed);
  assert.deepEqual(updates, [['companyEvents/event-1', 'published']]);
  status = 'cancelled';
  await assert.rejects(finishEventPublication(completed), /deleted or cancelled/);
  assert.equal(updates.length, 1);
});
