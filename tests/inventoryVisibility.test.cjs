const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/utils/inventoryVisibility.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const fixtures = [
  { id: 'public-inactive', isActive: false, availableForSamples: true, availableBags: 0, groupNames: [] },
  { id: 'public-active', isActive: true, availableForSamples: true, availableBags: 0, groupNames: [] },
  { id: 'not-samples', isActive: true, availableForSamples: false, availableBags: 5, groupNames: [] },
  { id: 'own-group', isActive: false, availableForSamples: true, groupNames: ['Exclusive'], allowedUserIds: ['customer'] },
  { id: 'other-group', isActive: true, availableForSamples: true, groupNames: ['Private'], allowedUserIds: ['other'] },
  { id: 'legacy', isActive: true, groupNames: [] },
];
function setup() {
  const calls = [];
  const firestore = {
    collection: (_, name) => ({ name, clauses: [] }),
    where: (field, op, value) => ({ field, op, value }),
    query: (ref, ...clauses) => ({ ...ref, clauses }),
    getDocs: async (ref) => {
      calls.push(ref);
      const matches = fixtures.filter(item => ref.clauses.every(({ field, op, value }) => op === 'array-contains'
        ? (item[field] || []).includes(value) : JSON.stringify(item[field]) === JSON.stringify(value)));
      return { docs: matches.map(item => ({ id: item.id, data: () => item })) };
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, require: () => firestore, console });
  return { fetch: module.exports.fetchReadableInventoryDocs, calls };
}
test('samples query ignores stock and active status, but preserves open/group access', async () => {
  const { fetch, calls } = setup();
  const docs = await fetch({}, { currentUserId: 'customer', samplesOnly: true });
  assert.deepEqual(Array.from(docs, doc => doc.id), ['public-inactive', 'public-active', 'own-group']);
  assert.ok(calls.every(call => call.clauses.some(clause => clause.field === 'availableForSamples' && clause.value === true)));
  assert.ok(calls.every(call => call.clauses.every(clause => clause.field !== 'isActive')));
});
test('ordinary order and contract inventory queries retain the active filter and group restrictions', async () => {
  const { fetch, calls } = setup();
  const docs = await fetch({}, { currentUserId: 'customer' });
  assert.deepEqual(Array.from(docs, doc => doc.id), ['public-active', 'not-samples', 'legacy']);
  assert.ok(calls.every(call => call.clauses.some(clause => clause.field === 'isActive' && clause.value === true)));
});
test('admin sample view still requires a checked Samples flag, not stock or active status', async () => {
  const { fetch } = setup();
  const docs = await fetch({}, { isAdmin: true, samplesOnly: true });
  assert.deepEqual(Array.from(docs, doc => doc.id), ['public-inactive', 'public-active', 'own-group', 'other-group']);
});
test('normal admin inventory continues returning all varieties', async () => {
  const { fetch } = setup();
  assert.equal((await fetch({}, { isAdmin: true })).length, fixtures.length);
});
