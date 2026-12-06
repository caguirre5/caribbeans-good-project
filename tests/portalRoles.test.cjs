const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/utils/portalRoles.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;

function setup(actorRoles, targetRoles, { active = true, rejectLog = false } = {}) {
  const records = new Map([
    ['users/actor', { roles: actorRoles, email: 'actor@example.com', isActive: true }],
    ['users/target', { roles: targetRoles, email: 'target@example.com', isActive: active }],
  ]);
  const firestore = {
    getFirestore: () => ({}),
    collection: (_, name) => name,
    doc: (_, name, id) => id ? name + '/' + id : 'systemLogs/log',
    serverTimestamp: () => 'server-time',
    runTransaction: async (_, callback) => {
      const writes = [];
      await callback({
        get: async (ref) => ({ exists: () => records.has(ref), data: () => records.get(ref) }),
        update: (ref, fields) => writes.push([ref, { ...records.get(ref), ...fields }]),
        set: (ref, fields) => writes.push([ref, fields]),
      });
      if (rejectLog) throw new Error('Audit log permission denied');
      writes.forEach(([ref, data]) => records.set(ref, data));
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    exports: module.exports,
    require: (name) => { assert.equal(name, 'firebase/firestore'); return firestore; },
  });
  const change = (role, grant, overrides = {}) => module.exports.changePortalRole({
    actorUid: 'actor', targetUid: 'target', role, grant, expectedRoles: [...targetRoles], ...overrides,
  });
  return { records, change };
}

test('only developer grants Owner; existing roles survive and Admin is included', async () => {
  const { records, change } = setup(['developer'], ['user', 'roaster']);
  await change('owner', true);
  assert.deepEqual(Array.from(records.get('users/target').roles), ['user', 'roaster', 'owner', 'admin']);
  assert.equal(records.get('systemLogs/log').context.role, 'owner');
  assert.equal(records.get('systemLogs/log').status, 'success');
});

test('removing Owner keeps Admin and unrelated roles', async () => {
  const { records, change } = setup(['developer'], ['user', 'owner', 'admin']);
  await change('owner', false);
  assert.deepEqual(Array.from(records.get('users/target').roles), ['user', 'admin']);
});

test('Owner can grant and remove Admin on ordinary accounts', async () => {
  const grant = setup(['owner', 'admin'], ['user', 'roaster']);
  await grant.change('admin', true);
  assert.deepEqual(Array.from(grant.records.get('users/target').roles), ['user', 'roaster', 'admin']);
  const revoke = setup(['owner', 'admin'], ['user', 'roaster', 'admin']);
  await revoke.change('admin', false);
  assert.deepEqual(Array.from(revoke.records.get('users/target').roles), ['user', 'roaster']);
});

for (const [name, actorRoles, targetRoles, role, grant] of [
  ['ordinary Admin cannot appoint another Admin', ['admin'], ['user'], 'admin', true],
  ['ordinary Admin cannot appoint Owner', ['admin'], ['user'], 'owner', true],
  ['Owner cannot appoint Owner', ['owner', 'admin'], ['user'], 'owner', true],
  ['Owner cannot revoke Owner', ['owner', 'admin'], ['owner', 'admin'], 'owner', false],
  ['Owner cannot remove Admin from Owner', ['owner', 'admin'], ['owner', 'admin'], 'admin', false],
  ['Developer cannot edit another Developer', ['developer'], ['developer', 'admin'], 'admin', false],
  ['ordinary user cannot appoint Admin', ['user'], ['user'], 'admin', true],
]) {
  test(name, async () => {
    const { records, change } = setup(actorRoles, targetRoles);
    await assert.rejects(change(role, grant));
    assert.deepEqual(records.get('users/target').roles, targetRoles);
    assert.equal(records.has('systemLogs/log'), false);
  });
}

test('self access changes are rejected', async () => {
  const { records, change } = setup(['developer', 'admin'], ['user']);
  await assert.rejects(change('owner', true, { targetUid: 'actor' }), /own access/);
  assert.deepEqual(records.get('users/actor').roles, ['developer', 'admin']);
});

test('runtime callers cannot use the manager to grant Developer', async () => {
  const { records, change } = setup(['developer'], ['user']);
  await assert.rejects(change('developer', true), /cannot be managed/);
  assert.deepEqual(records.get('users/target').roles, ['user']);
});

test('inactive accounts cannot receive privileged access', async () => {
  const { records, change } = setup(['developer'], ['user'], { active: false });
  await assert.rejects(change('owner', true), /Activate/);
  assert.deepEqual(records.get('users/target').roles, ['user']);
});

test('concurrent role changes require a fresh confirmation', async () => {
  const { records, change } = setup(['developer'], ['user']);
  records.set('users/target', { ...records.get('users/target'), roles: ['user', 'roaster'] });
  await assert.rejects(change('owner', true), /changed while/);
  assert.deepEqual(records.get('users/target').roles, ['user', 'roaster']);
});

test('revoked actor permissions are rechecked at commit time', async () => {
  const { records, change } = setup(['owner', 'admin'], ['user']);
  records.set('users/actor', { roles: ['admin'] });
  await assert.rejects(change('admin', true), /no longer have permission/);
  assert.deepEqual(records.get('users/target').roles, ['user']);
});

test('a missing target cannot be recreated by a role change', async () => {
  const { records, change } = setup(['developer'], ['user']);
  records.delete('users/target');
  await assert.rejects(change('owner', true), /no longer exists/);
  assert.equal(records.has('users/target'), false);
});

test('audit failure also prevents the role change', async () => {
  const { records, change } = setup(['developer'], ['user'], { rejectLog: true });
  await assert.rejects(change('owner', true), /Audit log/);
  assert.deepEqual(records.get('users/target').roles, ['user']);
});
