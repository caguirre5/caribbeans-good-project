const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function setup(fetch) {
  const source = read('src/utils/adminSamples.ts').replaceAll('import.meta.env.VITE_FULL_ENDPOINT', '"https://backend.test"');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, require() { throw new Error('Unexpected dependency'); }, fetch, AbortSignal });
  return module.exports;
}
const request = (extra = {}) => ({ id: 'old', createdBy: 'admin', source: 'admin', customerUid: null, customerName: 'Guest',
  customerEmail: 'guest@example.test', company: 'Roastery', phone: '123', createdAt: '2026-12-12T12:00:00Z',
  address: { line1: 'Old street', line2: '', city: 'Glasgow', region: '', postcode: 'G1', country: 'UK' }, ...extra });

test('previous guest contacts are deduplicated case-insensitively and use the latest shipping snapshot', () => {
  const api = setup();
  const original = [request(), request({ id: 'new', createdAt: '2026-12-13T12:00:00Z', customerEmail: 'GUEST@example.test', address: { line1: 'New street' } })];
  const before = JSON.stringify(original);
  const contacts = api.sampleContacts([], original);
  assert.equal(contacts.length, 1); assert.equal(contacts[0].uid, null); assert.equal(contacts[0].address.line1, 'New street');
  contacts[0].address.line1 = 'Next delivery';
  assert.equal(JSON.stringify(original), before);
});

test('registered accounts and history remain distinct; lookup never links an old guest document', () => {
  const api = setup();
  const guests = [request()];
  const contacts = api.sampleContacts([{ uid: 'user', name: 'Registered', email: 'GUEST@example.test', company: '', phone: '' }], guests);
  assert.equal(contacts.length, 1); assert.equal(contacts[0].uid, 'user'); assert.equal(contacts[0].fromHistory, true);
  assert.equal(guests[0].customerUid, null); assert.equal(guests[0].createdBy, 'admin');
});

test('legacy self-service requests can prefill a registered account but are not reclassified as guest contacts', () => {
  const api = setup();
  const history = [request({ source: undefined, createdBy: 'customer' })];
  assert.equal(api.sampleContacts([], history).length, 0);
  const contacts = api.sampleContacts([{ uid: 'customer', name: 'Customer', email: 'new@example.test', company: '', phone: '' }], history);
  assert.equal(contacts[0].address.line1, 'Old street');
  assert.equal(contacts[0].email, 'new@example.test');
});

test('the admin API sends one authenticated request, never automatically retries, and distinguishes uncertain results', async () => {
  const calls = [];
  const api = setup(async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => ({ id: 'saved' }) }; });
  assert.equal((await api.adminSampleRequest('token', 'create', { requestId: 'stable' })).id, 'saved');
  assert.equal(calls.length, 1); assert.equal(calls[0].options.headers.Authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(calls[0].options.body), { action: 'create', requestId: 'stable' });
  const unavailable = setup(async () => { throw new Error('Response lost'); });
  await assert.rejects(unavailable.adminSampleRequest('token', 'create'), error => error.uncertain === true);
  const invalid = setup(async () => ({ ok: false, status: 400, json: async () => ({ error: 'Invalid quantity' }) }));
  await assert.rejects(invalid.adminSampleRequest('token', 'create'), error => error.uncertain === false && error.message === 'Invalid quantity');
});

test('the admin composer follows the form standard and requires review before creating a request', () => {
  const source = read('src/components/AdminSampleRequest.tsx');
  assert.match(source, /styles\/admin-forms\.css/); assert.match(source, /className="admin-form /);
  assert.match(source, /Review request/); assert.match(source, /Confirm and create/);
  assert.match(source, /stage === 'sending'/); assert.match(source, /faCircleNotch/);
  assert.match(source, /Check saved request/); assert.match(source, /locked\.current/);
  assert.match(source, /Create another/); assert.match(source, /View request/);
  assert.doesNotMatch(source, /MAX_SAMPLES|max=\{6\}/);
  assert.match(source, /role="dialog" aria-modal="true"/);
  assert.match(source, /document\.body\.style\.overflow = overflow/);
  assert.match(source, /event\.key !== 'Tab'/);
});

test('customer search and selection use a single accessible combobox with keyboard navigation and clearing', () => {
  const form = read('src/components/AdminSampleRequest.tsx');
  const picker = read('src/components/SampleCustomerPicker.tsx');
  assert.match(form, /<SampleCustomerPicker contacts=\{contacts\}/);
  assert.doesNotMatch(form, /Find customer or previous contact|type="search"/);
  assert.equal((picker.match(/<input /g) || []).length, 1);
  for (const attribute of ['role="combobox"', 'aria-autocomplete="list"', 'aria-expanded={open}', 'aria-activedescendant=', 'role="listbox"', 'role="option"']) assert.ok(picker.includes(attribute));
  for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Escape']) assert.ok(picker.includes(`'${key}'`));
  assert.match(picker, /contact\.name.*contact\.email.*contact\.company/);
  assert.match(picker, /Clear selected customer/);
  assert.match(picker, /No matching customers or contacts/);
});

test('customer creation keeps its six-sample rules; only read access extends to server-linked customer UID', () => {
  const rules = read('docs/firestore-with-samples.rules');
  const creation = rules.slice(rules.indexOf('function validSampleRequest'), rules.indexOf('match /sampleRequests'));
  assert.match(creation, /data\.customerEmail == request\.auth\.token\.email/);
  assert.match(creation, /data\.keys\(\)\.size\(\) == 16/);
  assert.match(creation, /data\.totalSamples <= 6/);
  assert.match(rules, /resource\.data\.get\('customerUid', null\) == request\.auth\.uid/);
});
