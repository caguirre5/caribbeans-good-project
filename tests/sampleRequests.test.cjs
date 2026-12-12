const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/utils/sampleRequests.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const plain = (value) => JSON.parse(JSON.stringify(value));
const coffee = { farm: 'Farm', region: 'Antigua', variety: 'Bourbon', harvestYear: '2026', process: 'Washed', tastingNotes: 'Chocolate', isActive: true, availableForSamples: true, availableBags: 8, reservedBags: 2 };
const input = () => ({ requestId: 'sample123', createdBy: 'customer', customerName: ' Customer ', customerEmail: 'customer@example.com', phone: '', address: { line1: ' 1 Road ', line2: '', city: 'Glasgow', region: 'Scotland', postcode: 'G1', country: 'United Kingdom' }, notes: ' Notes ', sampleType: 'Green', items: [{ inventoryItemId: 'coffee', quantity: 2 }] });

function setup({ inventory = coffee, roles = ['admin'], denyInventory = false, denyCommit = false } = {}) {
  const records = new Map([['inventoryItems/coffee', inventory], ['users/admin', { roles }]]);
  let sequence = 0;
  const firestore = {
    collection: (_, name) => name,
    doc: (db, name, id) => typeof db === 'string' ? { id: `log${++sequence}`, path: `${db}/log${sequence}` } : { id, path: `${name}/${id}` },
    serverTimestamp: () => 'server-time', Timestamp: { now: () => 'history-time' },
    updateDoc: async (ref, value) => { if (denyCommit) throw new Error('Commit denied'); records.set(ref.path, { ...records.get(ref.path), ...plain(value) }); },
    runTransaction: async (_, callback) => {
      const writes = [];
      const result = await callback({
        get: async (ref) => {
          if (denyInventory && ref.path.startsWith('inventoryItems/')) throw new Error('Inventory permission denied');
          return { id: ref.id, exists: () => records.has(ref.path), data: () => records.get(ref.path) };
        },
        set: (ref, value) => writes.push([ref.path, plain(value)]),
        update: (ref, value) => writes.push([ref.path, { ...records.get(ref.path), ...plain(value) }]),
      });
      if (denyCommit) throw new Error('Commit denied');
      writes.forEach(([key, value]) => records.set(key, value));
      return result;
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, require: () => firestore });
  return { api: module.exports, records, db: {} };
}

test('sample snapshot includes inventory identity and region, without commercial weights or prices', () => {
  const { api } = setup();
  const item = plain(api.snapshotSampleItem('coffee', coffee, 2));
  assert.deepEqual(item, { inventoryItemId: 'coffee', varietyName: '2026 - Bourbon (Farm)', farm: 'Farm', region: 'Antigua', variety: 'Bourbon', harvestYear: '2026', process: 'Washed', tastingNotes: 'Chocolate', quantity: 2 });
  assert.equal(api.snapshotSampleItem('old', { variety: 'Old' }, 1).region, '');
});

test('creation saves a pending request and current inventory snapshot without changing any stock', async () => {
  const { api, records, db } = setup();
  const result = await api.createSampleRequest(db, input());
  assert.equal(result.created, true);
  const saved = records.get('sampleRequests/sample123');
  assert.equal(saved.status, 'pending');
  assert.equal(saved.customerName, 'Customer');
  assert.equal(saved.address.line1, '1 Road');
  assert.equal(saved.totalSamples, 2);
  assert.equal(saved.items[0].region, 'Antigua');
  assert.equal(saved.dispatchedAt, null);
  assert.deepEqual(records.get('inventoryItems/coffee'), coffee);
  assert.equal(records.size, 3);
});

test('retrying the same request does not create another record', async () => {
  const { api, records, db } = setup();
  await api.createSampleRequest(db, input());
  const retry = await api.createSampleRequest(db, input());
  assert.equal(retry.created, false);
  assert.equal(records.size, 3);
});

for (const [label, override] of [
  ['inactive', { isActive: false }],
  ['fully reserved', { reservedBags: 8 }], ['sold out', { availableBags: 0 }],
  ['invalid stock', { availableBags: 'not-a-number' }],
]) test(`samples remain available when inventory is ${label}, without any stock changes`, async () => {
  const { api, records, db } = setup({ inventory: { ...coffee, ...override } });
  await api.createSampleRequest(db, input());
  assert.equal(records.has('sampleRequests/sample123'), true);
  assert.deepEqual(records.get('inventoryItems/coffee'), { ...coffee, ...override });
});

for (const availableForSamples of [false, undefined]) test(`samples must be explicitly enabled (${availableForSamples})`, async () => {
  const { api, records, db } = setup({ inventory: { ...coffee, availableForSamples } });
  await assert.rejects(api.createSampleRequest(db, input()), /no longer available/);
  assert.equal(records.has('sampleRequests/sample123'), false);
});

test('inactive and fully reserved group coffee can be sampled when inventory read is authorized', async () => {
  const inventory = { ...coffee, isActive: false, availableBags: 0, reservedBags: 20, groupNames: ['Exclusive'], allowedUserIds: ['customer'] };
  const { api, records, db } = setup({ inventory });
  await api.createSampleRequest(db, input());
  assert.equal(records.get('sampleRequests/sample123').items[0].variety, coffee.variety);
  assert.deepEqual(records.get('inventoryItems/coffee'), inventory);
});

test('group permission failure cannot create a request', async () => {
  const { api, records, db } = setup({ denyInventory: true });
  await assert.rejects(api.createSampleRequest(db, input()), /permission denied/);
  assert.equal(records.has('sampleRequests/sample123'), false);
});

for (const [label, items] of [
  ['fraction', [{ inventoryItemId: 'coffee', quantity: 1.5 }]],
  ['zero', [{ inventoryItemId: 'coffee', quantity: 0 }]],
  ['over limit', [{ inventoryItemId: 'coffee', quantity: 7 }]],
  ['duplicates', [{ inventoryItemId: 'coffee', quantity: 1 }, { inventoryItemId: 'coffee', quantity: 1 }]],
  ['empty selection', []],
]) test(`rejects ${label}`, async () => {
  const { api, db } = setup();
  await assert.rejects(api.createSampleRequest(db, { ...input(), items }), /whole quantities/);
});

test('sample quantities do not represent commercial bags: six samples may come from a coffee with one sellable bag', async () => {
  const { api, db, records } = setup({ inventory: { ...coffee, availableBags: 1, reservedBags: 0 } });
  await api.createSampleRequest(db, { ...input(), items: [{ inventoryItemId: 'coffee', quantity: 6 }] });
  assert.equal(records.get('sampleRequests/sample123').totalSamples, 6);
  assert.equal(records.get('inventoryItems/coffee').availableBags, 1);
});

test('dispatch is atomic with its audit log, idempotent, and reversible without stock changes', async () => {
  const { api, records, db } = setup();
  await api.createSampleRequest(db, input());
  const actor = { uid: 'admin', email: 'admin@example.com' };
  assert.equal(await api.changeSampleStatus(db, 'sample123', 'pending', 'dispatched', actor), true);
  assert.equal(records.get('sampleRequests/sample123').dispatchedBy, 'admin');
  assert.equal(records.get('sampleRequests/sample123').statusHistory.length, 1);
  assert.equal([...records.keys()].filter((key) => key.startsWith('systemLogs/')).length, 1);
  assert.equal(await api.changeSampleStatus(db, 'sample123', 'pending', 'dispatched', actor), false);
  assert.equal([...records.keys()].filter((key) => key.startsWith('systemLogs/')).length, 1);
  await api.changeSampleStatus(db, 'sample123', 'dispatched', 'pending', actor);
  assert.equal(records.get('sampleRequests/sample123').dispatchedAt, null);
  assert.equal(records.get('sampleRequests/sample123').statusHistory.length, 2);
  assert.deepEqual(records.get('inventoryItems/coffee'), coffee);
});

test('a customer cannot dispatch samples', async () => {
  const { api, records, db } = setup({ roles: ['user'] });
  await api.createSampleRequest(db, input());
  await assert.rejects(api.changeSampleStatus(db, 'sample123', 'pending', 'dispatched', { uid: 'admin', email: null }), /Only administrators/);
  assert.equal(records.get('sampleRequests/sample123').status, 'pending');
});

test('a stale transition is rejected without writes', async () => {
  const { api, records, db } = setup();
  await api.createSampleRequest(db, input());
  await assert.rejects(api.changeSampleStatus(db, 'sample123', 'dispatched', 'dispatched', { uid: 'admin', email: null }), /another session/);
  assert.equal(records.get('sampleRequests/sample123').status, 'pending');
});

test('transaction failure leaves fulfilment and audit log unchanged', async () => {
  const { api, records, db } = setup({ denyCommit: true });
  records.set('sampleRequests/sample123', { status: 'pending' });
  await assert.rejects(api.changeSampleStatus(db, 'sample123', 'pending', 'dispatched', { uid: 'admin', email: null }), /Commit denied/);
  assert.equal(records.get('sampleRequests/sample123').status, 'pending');
  assert.equal([...records.keys()].some((key) => key.startsWith('systemLogs/')), false);
});

test('notification failures are recorded without changing request status', async () => {
  const { api, records, db } = setup();
  await api.createSampleRequest(db, input());
  await api.recordSampleNotifications(db, 'sample123', ['failed@example.com'], 4);
  assert.equal(records.get('sampleRequests/sample123').notifications.status, 'partial');
  assert.equal(records.get('sampleRequests/sample123').status, 'pending');
});

function formSetup({ saveFailure, emailFailure = false, duplicate = false, saveGate, notificationGate } = {}) {
  const source = ts.createSourceFile('SampleForm.tsx', fs.readFileSync(path.join(__dirname, '../src/components/SampleForm.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleSubmit') handler = node.initializer;
    ts.forEachChild(node, visit);
  }
  visit(source);
  const events = [];
  const messages = [];
  const state = {};
  const context = {
    selections: [{ inventoryItemId: 'coffee', quantity: 1 }], name: 'Customer', email: 'customer@example.com', phone: '',
    addrLine1: 'Road', addrLine2: '', city: 'Glasgow', region: 'Scotland', postcode: 'G1', country: 'UK', notes: '', sampleType: 'Green',
    submittingRef: { current: false }, requestIdRef: { current: null },
    currentUser: { uid: 'customer', email: 'customer@example.com', getIdToken: async () => 'token' },
    getFirestore: () => ({}), collection: () => ({}), doc: () => ({ id: 'sample123' }),
    createSampleRequest: async () => { events.push('save'); await saveGate; if (saveFailure) throw saveFailure; return { id: 'sample123', created: !duplicate, items: [] }; },
    fetch: async (url, options) => { events.push('email'); messages.push({ url, ...JSON.parse(options.body) }); return { ok: !emailFailure, status: 500 }; },
    recordSampleNotifications: async (_, __, failed) => { events.push('notifications'); await notificationGate; state.failed = failed.length; },
    buildAdminNotification: (_, requestNo) => ({ title: 'New sample request', rows: [{ label: 'Request reference', value: requestNo }] }),
    buildCustomerEmailHTML: () => 'customer-confirmation', AbortSignal,
    customerTemplate: require('./helpers/customerContentHarness.cjs')().customerTemplate,
    alert: (message) => { throw new Error(message); }, console: { error: () => {} },
  };
  for (const name of ['Status', 'ErrorMessage', 'NotificationWarning', 'SavedRequestNo', 'Selections', 'SelectedVariety', 'Amount', 'StockAvailable', 'SampleType', 'Notes']) context[`set${name}`] = (value) => { state[name] = value; };
  const code = ts.transpileModule(`const handle = ${handler.getText(source).replace('import.meta.env.VITE_FULL_ENDPOINT', '"https://backend.example.com"')};`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  const submit = vm.runInNewContext(`${code}\nhandle;`, context);
  return { events, messages, state, submit: () => submit({ preventDefault() {} }) };
}

test('form saves before sending emails', async () => {
  const form = formSetup(); await form.submit();
  assert.deepEqual(form.events, ['save', 'email', 'email', 'email', 'email', 'notifications']);
  assert.equal(form.state.Status, 'success');
});

test('failed persistence prevents every email', async () => {
  const form = formSetup({ saveFailure: new Error('Save failed') }); await form.submit();
  assert.deepEqual(form.events, ['save']);
  assert.equal(form.state.Status, 'error');
});

test('failed emails preserve success and clearly warn against duplicate submission', async () => {
  const form = formSetup({ emailFailure: true }); await form.submit();
  assert.equal(form.state.Status, 'success');
  assert.equal(form.state.failed, 4);
  assert.match(form.state.NotificationWarning, /do not need to submit it again/);
});

test('duplicate submission does not resend emails', async () => {
  const form = formSetup({ duplicate: true }); await form.submit();
  assert.deepEqual(form.events, ['save']);
  assert.equal(form.state.Status, 'success');
});

test('double clicks cannot submit twice', async () => {
  const form = formSetup(); await Promise.all([form.submit(), form.submit()]);
  assert.equal(form.events.filter((event) => event === 'save').length, 1);
});

test('loading stays active during persistence and notifications before showing success', async () => {
  let finishSave;
  let finishNotifications;
  const form = formSetup({
    saveGate: new Promise((resolve) => { finishSave = resolve; }),
    notificationGate: new Promise((resolve) => { finishNotifications = resolve; }),
  });
  const submission = form.submit();
  assert.equal(form.state.Status, 'submitting');
  assert.deepEqual(form.events, ['save']);
  finishSave();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(form.state.Status, 'submitting');
  assert.equal(form.events.at(-1), 'notifications');
  finishNotifications();
  await submission;
  assert.equal(form.state.Status, 'success');
  assert.equal(form.state.SavedRequestNo, 'S-SAMPLE12');
});

test('failed persistence retains selections and customer fields for correction or retry', async () => {
  const form = formSetup({ saveFailure: new Error('Save failed') });
  await form.submit();
  assert.equal(form.state.Status, 'error');
  for (const field of ['Selections', 'Notes', 'SampleType', 'SelectedVariety']) assert.equal(form.state[field], undefined);
});

function emailSetup(items) {
  const source = ts.createSourceFile('SampleForm.tsx', fs.readFileSync(path.join(__dirname, '../src/components/SampleForm.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = [];
  const names = ['escapeHtml', 'buildSampleRows', 'buildAdminNotification', 'buildCustomerEmailHTML'];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && names.includes(node.name.getText(source))) {
      declarations.push(`const ${node.name.getText(source)} = ${node.initializer.getText(source)};`);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.equal(declarations.length, names.length);
  const code = ts.transpileModule(declarations.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return vm.runInNewContext(`${code}\n({ admin: (items, requestNo) => renderInternalEmail(buildAdminNotification(items, requestNo)).html, customer: buildCustomerEmailHTML });`, {
    renderInternalEmail: require('../docs/backend/Backend Str/Main/routes/internalEmailTemplate').renderInternalEmail,
    ...require('./helpers/customerContentHarness.cjs')(),
    selections: items, name: 'Customer', email: 'customer@example.com', phone: '+44 1234',
    addrLine1: '1 Road', addrLine2: 'Unit 2', city: 'Glasgow', region: 'Scotland', postcode: 'G1', country: 'United Kingdom',
    notes: 'Please ring the bell', sampleType: 'Roasted',
  });
}

test('both sample emails include all coffee details, quantity and shipping information', () => {
  const { api } = setup();
  const templates = emailSetup([api.snapshotSampleItem('coffee', coffee, 2)]);
  for (const html of [templates.admin(undefined, 'S-SAMPLE12'), templates.customer()]) {
    for (const value of ['Farm:', 'Region:', 'Harvest year:', 'Process:', 'Tasting notes:', 'Bourbon', 'Antigua', '2026', 'Washed', 'Chocolate', 'Roasted', '1 Road', 'Unit 2', 'Glasgow', 'Scotland', 'G1', 'United Kingdom', 'Please ring the bell']) {
      assert.ok(html.includes(value), `Missing email content: ${value}`);
    }
    assert.match(html, /(?:>2<\/td>|Sample bags: 2)/);
  }
});

test('staff email identifies the saved request and directs staff to Admin Samples, not customers', () => {
  const templates = emailSetup([]);
  const admin = templates.admin([], 'S-SAMPLE12');
  assert.match(admin, /S-SAMPLE12/);
  assert.match(admin, /Review sample request/);
  assert.match(admin, /Internal notification/);
  assert.match(admin, /href="https:\/\/www\.caribbeangoods\.co\.uk\/Portal"/);
  assert.match(admin, />Pending<\/td>/);
  assert.doesNotMatch(templates.customer(), /Admin &gt; Samples/);
});

test('coffee email details escape HTML and handle empty optional metadata', () => {
  const { api } = setup();
  const templates = emailSetup([api.snapshotSampleItem('coffee', {
    farm: 'Farm <script>alert(1)</script>', variety: 'A & B', tastingNotes: '"Honey"',
  }, 1)]);
  const html = templates.admin(undefined, 'S-<unsafe>');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /Farm &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /&quot;Honey&quot;/);
  assert.match(html, /Region: -/);
  assert.match(html, /S-&lt;unsafe&gt;/);
});

test('submission sends one notification per staff recipient with reference and preserves customer confirmation', async () => {
  const form = formSetup();
  await form.submit();
  assert.deepEqual(form.messages.map(({ recipientEmail }) => recipientEmail), [
    'caguirre.dt@gmail.com', 'info@caribbeangoods.co.uk', 'touillonoceane@gmail.com', 'customer@example.com',
  ]);
  for (const message of form.messages.slice(0, 3)) {
    assert.match(message.subject, /S-SAMPLE12/);
    assert.equal(message.notification.rows[0].value, 'S-SAMPLE12');
    assert.equal(message.html, undefined);
    assert.equal(message.url, 'https://backend.example.com/resourcelibray/sendalert');
  }
  assert.equal(form.messages[3].html, 'customer-confirmation');
  assert.equal(form.messages[3].notification, undefined);
  assert.equal(form.messages[3].customerTemplate.version, 'customer-v1');
  assert.equal(form.messages[3].url, 'https://backend.example.com/email/sendCustomEmail');
});
