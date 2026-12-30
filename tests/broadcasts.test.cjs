const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/utils/broadcasts.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;

function setup(capabilities = ['broadcasts-v1', 'broadcasts-direct-v1']) {
  const module = { exports: {} };
  const calls = [];
  let id = 0;
  vm.runInNewContext(compiled, { module, exports: module.exports, crypto: { randomUUID: () => `id-${++id}` },
    require: name => {
      assert.equal(name, './bulkEmail');
      return { bulkEmailRequest: async payload => { calls.push(payload); return payload.action === 'info' ? { capabilities } : { drafts: [], groups: [], users: [] }; } };
    },
  });
  return { ...module.exports, calls };
}

test('new messages default to all eligible users, not an event or a live send', () => {
  const api = setup();
  const draft = api.newBroadcastDraft();
  assert.equal(draft.revision, 0);
  assert.equal(draft.audience.mode, 'all');
  assert.equal(draft.sendJobId, undefined);
  assert.equal(draft.blocks[0].type, 'paragraph');
});

test('block ordering is immutable and cannot move beyond the list', () => {
  const api = setup();
  const blocks = [api.newBroadcastBlock('heading'), api.newBroadcastBlock('list')];
  assert.equal(api.moveBroadcastBlock(blocks, 0, -1), blocks);
  assert.equal(api.moveBroadcastBlock(blocks, 1, 1), blocks);
  const moved = api.moveBroadcastBlock(blocks, 1, -1);
  assert.equal(moved[0], blocks[1]);
  assert.equal(blocks[0].type, 'heading');
});

test('dirty tracking includes content and audience, but excludes stored send metadata', () => {
  const api = setup();
  const draft = api.newBroadcastDraft();
  const key = api.broadcastContentKey(draft);
  assert.equal(api.broadcastContentKey({ ...draft, revision: 2, sendJobId: 'send-1' }), key);
  assert.notEqual(api.broadcastContentKey({ ...draft, subject: 'Changed' }), key);
  assert.notEqual(api.broadcastContentKey({ ...draft, audience: { mode: 'selected', groupIds: [], userIds: [] } }), key);
});

test('the section requires the new backend capability before loading its library', async () => {
  const old = setup([]);
  await assert.rejects(old.getBroadcastLibrary(), /Update the backend/);
  assert.equal(old.calls.length, 1);
  await assert.rejects(setup(['broadcasts-v1']).getBroadcastLibrary(), /Update the backend/);
  const api = setup();
  await api.getBroadcastLibrary();
  assert.deepEqual(api.calls.map(call => call.action), ['info', 'broadcastData']);
});

test('the composer sends directly with a recipient confirmation and optional saved messages', () => {
  const page = fs.readFileSync(path.join(__dirname, '../src/pages/Portal/AdminSection/BroadcastsManager.tsx'), 'utf8');
  assert.match(page, /sandbox="" srcDoc=\{preview\.html\}/);
  assert.doesNotMatch(page, /dangerouslySetInnerHTML/);
  assert.match(page, /action: 'sendBroadcast'/);
  assert.match(page, /audienceFingerprint: preview\.audience\.fingerprint/);
  assert.match(page, /confirmed: true/);
  assert.doesNotMatch(page, /sendTestBroadcast|testJobId|Inbox preview text/);
  assert.match(page, /Save for later/);
  assert.match(page, /<summary>Saved messages<\/summary>/);
  assert.match(page, /view === 'history' && <BulkEmailHistory/);
  assert.doesNotMatch(page, /purposeFilter="general"/);
  assert.match(page, /type="checkbox" checked=\{audienceReviewed\}/);
  assert.match(page, /disabled=\{busy \|\| !audienceReviewed \|\| !validPreview\}/);
  const admin = fs.readFileSync(path.join(__dirname, '../src/pages/Portal/AdminSection/Admin.tsx'), 'utf8');
  assert.match(admin, /lazy\(\(\) => import\('\.\/BroadcastsManager'\)\)/);
  assert.match(admin, /id: 'broadcasts'/);
});
