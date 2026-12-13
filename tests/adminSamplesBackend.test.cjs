const test = require('node:test');
const assert = require('node:assert/strict');
const createHandler = require('../docs/backend/Backend Str/Main/routes/sampleAdmin');
const coffee = { availableForSamples: true, farm: 'Farm & Co', region: 'Antigua', variety: 'Bourbon', process: 'Washed', harvestYear: '2026', tastingNotes: 'Chocolate', availableBags: 1, reservedBags: 1, isActive: false };
const input = () => ({ action: 'create', confirmed: true, requestId: 'sample_12345', customerUid: null,
  customerName: 'Test customer', customerEmail: 'guest@example.test', company: 'Roastery', phone: '123',
  address: { line1: '1 Road', line2: '', city: 'Glasgow', region: 'Scotland', postcode: 'G1', country: 'United Kingdom' },
  notes: 'Some notes', sampleType: 'Green', items: [{ inventoryItemId: 'coffee', quantity: 8 }], notifyCustomer: true });

function setup() {
  const records = new Map([['users/admin', { isActive: true, roles: ['admin'], email: 'admin@example.test' }],
    ['users/developer', { isActive: true, roles: ['developer'], email: 'developer@example.test' }],
    ['users/customer', { isActive: true, roles: ['user'], email: 'customer@example.test', emailVerified: true, firstName: 'Customer', lastName: 'Test' }],
    ['inventoryItems/coffee', structuredClone(coffee)]]);
  const authUsers = new Map([['customer@example.test', { uid: 'customer', email: 'customer@example.test' }]]);
  const state = { failCommit: null, failUpdate: false, failEmails: false, mailGate: null };
  const calls = [];
  let sequence = 0;
  const snap = key => ({ id: key.split('/').at(-1), exists: records.has(key), data: () => structuredClone(records.get(key)) });
  const ref = key => ({ key, id: key.split('/').at(-1), get: async () => snap(key), update: async value => {
    if (state.failUpdate) throw new Error('Update failed'); records.set(key, { ...records.get(key), ...structuredClone(value) });
  } });
  const collection = name => ({ doc: id => ref(`${name}/${id || `generated_${++sequence}`}`), get: async () => ({ docs: [...records.keys()].filter(key => key.startsWith(`${name}/`)).map(snap) }) });
  let queue = Promise.resolve();
  const db = { collection, runTransaction: callback => {
    const run = queue.then(async () => {
      const writes = [];
      const result = await callback({ get: document => document.get(), set: (document, value) => writes.push([document.key, structuredClone(value)]),
        update: (document, value) => writes.push([document.key, { ...records.get(document.key), ...structuredClone(value) }]) });
      const failure = state.failCommit; state.failCommit = null;
      if (failure === 'before') throw new Error('Commit failed');
      for (const [key, value] of writes) records.set(key, value);
      if (failure === 'after') throw new Error('Commit response lost');
      return result;
    }); queue = run.catch(() => {}); return run;
  } };
  const firestore = () => db;
  firestore.FieldValue = { serverTimestamp: () => 'server-time' };
  const admin = { firestore, auth: () => ({ verifyIdToken: async (token, revoked) => {
    assert.equal(revoked, true);
    if (!records.has(`users/${token}`)) throw new Error('Invalid session');
    return { uid: token, email: records.get(`users/${token}`).email };
  }, getUserByEmail: async address => {
    if (authUsers.has(address)) return authUsers.get(address);
    const error = new Error('Missing'); error.code = 'auth/user-not-found'; throw error;
  } }) };
  const sender = { sendEmail: message => ({ promise: async () => {
    calls.push(structuredClone(message)); await state.mailGate;
    assert.ok(records.has('sampleRequests/sample_12345'), 'emails must follow a committed request');
    if (state.failEmails) { const error = new Error('SES rejected'); error.code = 'MessageRejected'; throw error; }
    return { MessageId: 'accepted' };
  } }) };
  const handler = createHandler({ admin, sender });
  const request = async (body = input(), token = 'admin') => {
    let status = 200, result;
    const res = { status(value) { status = value; return res; }, json(value) { result = structuredClone(value); return res; } };
    await handler({ headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status, body: result };
  };
  return { records, authUsers, state, calls, request };
}

test('missing, revoked, inactive and non-admin sessions cannot create requests or send emails', async () => {
  for (const [token, code] of [[null, 401], ['missing', 401], ['customer', 403], ['inactive', 403]]) {
    const api = setup(); api.records.set('users/inactive', { isActive: false, roles: ['admin'] });
    assert.equal((await api.request(input(), token)).status, code);
    assert.equal(api.calls.length, 0); assert.equal(api.records.has('sampleRequests/sample_12345'), false);
  }
});

test('admin and developer can exceed six total samples without changing commercial stock', async () => {
  for (const actor of ['admin', 'developer']) {
    const api = setup(); const result = await api.request(input(), actor);
    assert.equal(result.status, 200);
    const saved = api.records.get('sampleRequests/sample_12345');
    assert.equal(saved.totalSamples, 8); assert.equal(saved.source, 'admin'); assert.equal(saved.createdBy, actor);
    assert.equal(saved.customerUid, null); assert.equal(saved.customerEmail, 'guest@example.test');
    assert.deepEqual(api.records.get('inventoryItems/coffee'), coffee);
    assert.equal(saved.items[0].tastingNotes, 'Chocolate');
    assert.equal(api.calls.length, 4);
    assert.ok([...api.records.values()].some(record => record.action === 'sample.request.create'));
  }
});

test('more than six different coffees are validated and snapshotted without a business cap', async () => {
  const api = setup();
  const items = Array.from({ length: 12 }, (_, index) => {
    const id = `coffee${index}`; api.records.set(`inventoryItems/${id}`, { ...coffee, variety: `Coffee ${index}` });
    return { inventoryItemId: id, quantity: index + 1 };
  });
  assert.equal((await api.request({ ...input(), items })).status, 200);
  assert.equal(api.records.get('sampleRequests/sample_12345').items.length, 12);
  assert.equal(api.records.get('sampleRequests/sample_12345').totalSamples, 78);
});

test('coffee availability, integer quantities, required fields and confirmation are enforced server-side', async () => {
  for (const patch of [{ confirmed: false }, { items: [] }, { customerName: '' }, { customerEmail: 'bad' },
    { notifyCustomer: 'yes' }, { customerUid: '../unsafe' }, { address: {} },
    { items: [null] }, { items: [{ inventoryItemId: 'coffee', quantity: 0 }] }, { items: [{ inventoryItemId: 'coffee', quantity: 1.2 }] },
    { items: [{ inventoryItemId: 'coffee', quantity: 1 }, { inventoryItemId: 'coffee', quantity: 2 }] }]) {
    const api = setup(); assert.equal((await api.request({ ...input(), ...patch })).status, 400);
    assert.equal(api.calls.length, 0); assert.equal(api.records.has('sampleRequests/sample_12345'), false);
  }
  const api = setup(); api.records.set('inventoryItems/coffee', { ...coffee, availableForSamples: false });
  assert.equal((await api.request()).status, 400); assert.equal(api.calls.length, 0);
});

test('registered customers are associated separately from the actual administrator creator', async () => {
  const api = setup();
  assert.equal((await api.request({ ...input(), customerUid: 'customer', customerEmail: 'CUSTOMER@example.test' })).status, 200);
  const saved = api.records.get('sampleRequests/sample_12345');
  assert.equal(saved.customerUid, 'customer'); assert.equal(saved.createdBy, 'admin');
  assert.equal(api.calls.at(-1).Destination.ToAddresses[0], 'customer@example.test');
  assert.match(api.calls.at(-1).Message.Body.Html.Data, />View the portal</);
});

test('a known email cannot be saved as a guest or assigned to an unrelated or inactive account', async () => {
  for (const [patch, mutate] of [[{ customerEmail: 'Customer@example.test' }],
    [{ customerUid: 'customer' }], [{ customerUid: 'customer', customerEmail: 'customer@example.test' }, api => api.records.get('users/customer').isActive = false]]) {
    const api = setup(); mutate?.(api);
    assert.equal((await api.request({ ...input(), ...patch })).status, 400);
    assert.equal(api.calls.length, 0);
  }
});

test('guest confirmation has the social shell, escaped coffee/customer content, and no portal action', async () => {
  const api = setup(); await api.request({ ...input(), customerName: '<script>name</script>', notes: '<img src=x>' });
  const customer = api.calls.at(-1).Message.Body.Html.Data;
  assert.equal((customer.match(/<!DOCTYPE html>/gi) || []).length, 1);
  for (const icon of ['instagram', 'facebook', 'linkedin', 'youtube']) assert.match(customer, new RegExp(`/email/social/${icon}\\.png`));
  assert.match(customer, /&lt;script&gt;name/); assert.match(customer, /&lt;img src=x&gt;/);
  assert.doesNotMatch(customer, /<script>|<img src=x>|href="[^\"]*\/Portal/);
  assert.match(api.calls[0].Message.Body.Html.Data, /Internal notification/);
  assert.doesNotMatch(api.calls[0].Message.Body.Html.Data, /\/email\/social/);
});

test('customer confirmation can be disabled without suppressing staff notifications', async () => {
  const api = setup(); await api.request({ ...input(), notifyCustomer: false });
  assert.equal(api.calls.length, 3);
  assert.ok(api.calls.every(message => message.Destination.ToAddresses[0] !== 'guest@example.test'));
  assert.equal(api.records.get('sampleRequests/sample_12345').notifyCustomer, false);
});

test('double clicks, concurrent submissions and replayed IDs create and notify only once', async () => {
  const api = setup();
  const results = await Promise.all([api.request(), api.request()]);
  assert.ok(results.every(result => result.status === 200));
  assert.equal(results.filter(result => result.body.created).length, 1); assert.equal(api.calls.length, 4);
  assert.equal((await api.request()).body.created, false); assert.equal(api.calls.length, 4);
  assert.equal((await api.request({ ...input(), notes: 'Different request' })).status, 409); assert.equal(api.calls.length, 4);
});

test('failed persistence sends nothing and a lost commit result can be checked without a duplicate', async () => {
  for (const failure of ['before', 'after']) {
    const api = setup(); api.state.failCommit = failure;
    assert.equal((await api.request()).status, 500); assert.equal(api.calls.length, 0);
    const checked = await api.request({ action: 'status', requestId: input().requestId });
    assert.equal(checked.status, failure === 'before' ? 404 : 200);
    const retry = await api.request(); assert.equal(retry.status, 200);
    assert.equal(api.calls.length, failure === 'before' ? 4 : 0);
  }
});

test('failed or unconfirmed email outcomes leave the request saved and are never resent on replay', async () => {
  for (const failure of ['failEmails', 'failUpdate']) {
    const api = setup(); api.state[failure] = true;
    const result = await api.request();
    assert.equal(result.status, 200); assert.equal(api.records.get('sampleRequests/sample_12345').status, 'pending');
    assert.equal(result.body.notifications.status, failure === 'failEmails' ? 'failed' : 'unconfirmed');
    assert.equal(api.calls.length, 4); await api.request(); assert.equal(api.calls.length, 4);
  }
});

test('customer picker exposes only needed active contact fields and requires administrator access', async () => {
  const api = setup(); api.records.get('users/customer').secret = 'never return this';
  api.records.set('users/disabled', { isActive: true, disabled: true, email: 'disabled@example.test' });
  const result = await api.request({ action: 'customers' });
  assert.equal(result.status, 200); assert.ok(result.body.customers.find(user => user.name === 'Customer Test'));
  assert.doesNotMatch(JSON.stringify(result.body), /secret|never return|disabled@example/);
  assert.equal((await api.request({ action: 'customers' }, 'customer')).status, 403);
});

test('linking is explicit, matching-email only, idempotent, audited and preserves all original snapshots', async () => {
  const api = setup(); await api.request(); const original = structuredClone(api.records.get('sampleRequests/sample_12345'));
  api.records.set('users/guest', { isActive: true, emailVerified: true, email: 'guest@example.test' });
  api.authUsers.set('guest@example.test', { uid: 'guest', email: 'guest@example.test' });
  assert.equal((await api.request({ action: 'link', requestId: input().requestId, customerUid: 'guest' })).status, 400);
  assert.equal((await api.request({ action: 'link', requestId: input().requestId, customerUid: 'customer', confirmed: true })).status, 400);
  assert.equal((await api.request({ action: 'link', requestId: input().requestId, customerUid: 'guest', confirmed: true })).status, 200);
  const saved = api.records.get('sampleRequests/sample_12345');
  assert.equal(saved.customerUid, 'guest'); assert.equal(saved.createdBy, 'admin');
  for (const key of ['address', 'items', 'customerName', 'customerEmail', 'createdAt', 'notes']) assert.deepEqual(saved[key], original[key]);
  assert.equal(api.calls.length, 4);
  await api.request({ action: 'link', requestId: input().requestId, customerUid: 'guest', confirmed: true });
  assert.equal([...api.records.values()].filter(record => record.action === 'sample.customer.link').length, 1);
});
