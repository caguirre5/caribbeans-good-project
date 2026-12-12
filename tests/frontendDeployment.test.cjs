const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const checks = import(pathToFileURL(path.join(root, 'scripts/check-frontend-deployment.mjs')).href);

function environment() {
  return {
    VITE_AUTH0_DOMAIN: 'public-configuration.example',
    VITE_AUTH0_CLIENT_ID: 'public-client-id',
    VITE_FIREBASE_API_KEY: 'public-browser-configuration',
    VITE_FIREBASE_AUTH_DOMAIN: 'caribbean-goods-db.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'caribbean-goods-db',
    VITE_FIREBASE_STORAGE_BUCKET: 'caribbean-goods-db.appspot.com',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123',
    VITE_FIREBASE_APP_ID: 'public-app-id',
    VITE_FIREBASE_MEASUREMENT_ID: 'public-measurement-id',
    VITE_FULL_ENDPOINT: 'https://carbnodes.info',
    VITE_ORDER_PHOTOS_ENABLED: 'true',
  };
}

function build(t, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-frontend-deploy-test-'));
  t.after(() => {
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('cg-frontend-deploy-test-'));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  for (const [name, value] of Object.entries({
    'index.html': '<html><script src="/assets/index-hash.js"></script></html>',
    'assets/index-hash.js': 'console.log("public frontend");',
    'assets/logo-hash.png': Buffer.from([137, 80, 78, 71]),
    ...extra,
  })) {
    const target = path.join(directory, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
  }
  return directory;
}

test('accepts the current production configuration and a trailing backend slash', async () => {
  const { checkEnvironment } = await checks;
  assert.doesNotThrow(() => checkEnvironment(environment()));
  assert.doesNotThrow(() => checkEnvironment({ ...environment(), VITE_FULL_ENDPOINT: 'https://carbnodes.info/' }));
});

test('rejects each missing or blank required variable without printing values', async () => {
  const { checkEnvironment, requiredEnvironmentKeys } = await checks;
  for (const key of requiredEnvironmentKeys) {
    for (const value of [undefined, '', '  ']) {
      assert.throws(() => checkEnvironment({ ...environment(), [key]: value }), (error) => {
        assert.ok(error.message.includes(key));
        assert.ok(!error.message.includes('public-browser-configuration'));
        return true;
      });
    }
  }
});

for (const [key, value] of [
  ['VITE_FIREBASE_PROJECT_ID', 'different-project'],
  ['VITE_FULL_ENDPOINT', 'http://localhost:3000'],
  ['VITE_FULL_ENDPOINT', 'http://carbnodes.info'],
  ['VITE_FULL_ENDPOINT', 'https://carbnodes.info.untrusted.example'],
  ['VITE_ORDER_PHOTOS_ENABLED', 'false'],
]) {
  test(`rejects unsafe production setting ${key}=${value}`, async () => {
    const { checkEnvironment } = await checks;
    assert.throws(() => checkEnvironment({ ...environment(), [key]: value }));
  });
}

test('accepts a public frontend build with assets and legal text', async (t) => {
  const { checkOutput } = await checks;
  const files = checkOutput(build(t, { 'PrivacyPolicy.txt': 'Public legal information' }));
  assert.ok(files.includes('index.html'));
  assert.ok(files.includes('assets/index-hash.js'));
  assert.equal(files.length, 4);
});

test('accepts the public social icons used by the email footer', async (t) => {
  const { checkOutput } = await checks;
  const icons = Object.fromEntries(['instagram', 'facebook', 'linkedin', 'youtube'].map(name => [
    `email/social/${name}.png`, fs.readFileSync(path.join(root, `public/email/social/${name}.png`)),
  ]));
  const files = checkOutput(build(t, icons));
  for (const name of Object.keys(icons)) assert.ok(files.includes(name));
});

for (const name of [
  '.env', '.env.production', 'assets/.env.local', 'private.pem', 'private.key',
  'index.js.map', 'credentials', 'serviceAccountKey.json', 'service-account.json',
  'firebase-adminsdk-example.json', 'docs/backend/server.js', 'src/private.js',
  'node_modules/example/index.js', '.aws/config', '.git/config',
]) {
  test(`rejects private or source output ${name}`, async (t) => {
    const { checkOutput } = await checks;
    assert.throws(() => checkOutput(build(t, { [name]: 'not public' })), /Private|source/);
  });
}

test('rejects a private-key marker embedded inside a bundle', async (t) => {
  const { checkOutput } = await checks;
  const marker = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  assert.throws(() => checkOutput(build(t, { 'assets/unsafe.js': marker })), /Private key/);
});

test('rejects missing or empty entry points and missing JavaScript', async (t) => {
  const { checkOutput } = await checks;
  const directory = build(t);
  fs.unlinkSync(path.join(directory, 'index.html'));
  assert.throws(() => checkOutput(directory), /index.html/);
  fs.writeFileSync(path.join(directory, 'index.html'), '');
  assert.throws(() => checkOutput(directory), /index.html/);
  fs.writeFileSync(path.join(directory, 'index.html'), '<html></html>');
  fs.unlinkSync(path.join(directory, 'assets/index-hash.js'));
  assert.throws(() => checkOutput(directory), /JavaScript/);
});

test('rejects symlinked files and directories', { skip: process.platform === 'win32' }, async (t) => {
  const { checkOutput } = await checks;
  for (const type of ['file', 'dir']) {
    const directory = build(t);
    const target = type === 'file' ? path.join(directory, 'index.html') : path.join(directory, 'assets');
    fs.symlinkSync(target, path.join(directory, `linked-${type}`), type);
    assert.throws(() => checkOutput(directory), /Symlink/);
  }
});

test('AWS deployment permissions are limited to the frontend bucket and distribution', () => {
  const policy = JSON.parse(fs.readFileSync(path.join(root, 'infra/github-actions/permissions.json'), 'utf8'));
  const allowed = new Map([
    ['arn:aws:s3:::caribbeangoods-frontend', ['s3:ListBucket', 's3:GetBucketLocation']],
    ['arn:aws:s3:::caribbeangoods-frontend/*', ['s3:PutObject', 's3:GetObject', 's3:AbortMultipartUpload']],
    ['arn:aws:cloudfront::932727319847:distribution/E2SJWY5B8C43JB', ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation']],
  ]);
  assert.equal(policy.Statement.length, allowed.size);
  for (const statement of policy.Statement) {
    assert.equal(statement.Effect, 'Allow');
    assert.deepEqual(statement.Action, allowed.get(statement.Resource));
    assert.ok(!statement.Action.some((action) => /Delete|\*/.test(action)));
  }
});

test('OIDC trust authorizes only the exact repository main branch and AWS audience', () => {
  const policy = JSON.parse(fs.readFileSync(path.join(root, 'infra/github-actions/trust-policy.json'), 'utf8'));
  assert.equal(policy.Statement.length, 1);
  const statement = policy.Statement[0];
  assert.equal(statement.Effect, 'Allow');
  assert.equal(statement.Action, 'sts:AssumeRoleWithWebIdentity');
  assert.equal(statement.Principal.Federated, 'arn:aws:iam::932727319847:oidc-provider/token.actions.githubusercontent.com');
  assert.equal(statement.Condition.StringEquals['token.actions.githubusercontent.com:aud'], 'sts.amazonaws.com');
  assert.deepEqual(statement.Condition.StringEquals['token.actions.githubusercontent.com:sub'], [
    'repo:caguirre5/caribbeans-good-project:ref:refs/heads/main',
    'repo:caguirre5@107177715/caribbeans-good-project@728395072:ref:refs/heads/main',
  ]);
});
