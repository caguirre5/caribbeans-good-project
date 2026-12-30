const assert = require('node:assert/strict');
const createHandler = require('../../docs/backend/Backend Str/Main/routes/eventParticipation');
const time = Date.parse('2027-01-01T12:00:00Z');
const event = (override = {}) => ({ title: 'Coffee cupping', description: 'Meet the producers', location: 'Glasgow', tag: '',
  status: 'published', isAllDay: false, startAt: { seconds: time / 1000 + 86400 }, endAt: null, startDate: null, endDate: null,
  participation: { mode: 'registration', approval: 'automatic', capacity: 1, closesAtMs: null, isOpen: true },
  participationRevision: 1, participantCount: 0, participationCounts: { interested: 0, pending: 0, confirmed: 0, declined: 0, cancelled: 0 }, ...override });

module.exports = function harness() {
  const records = new Map([['companyEvents/event1', event()],
    ['users/admin', { roles: ['admin'], isActive: true, email: 'admin@example.test' }],
    ['users/developer', { roles: ['developer'], isActive: true, email: 'developer@example.test' }],
    ...['alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace'].map(name => [`users/${name}`, { isActive: true, roles: ['roaster'], firstName: name, email: `${name}@example.test` }])]);
  const state = { now: time, failCommit: null, sendError: null, mailGate: null, failResultCommit: false, authError: false, storageError: null };
  const calls = [];
  const objects = new Map(), storageCalls = [];
  let sequence = 0;
  const snapshot = key => ({ id: key.split('/').at(-1), exists: records.has(key), data: () => structuredClone(records.get(key)) });
  const ref = key => ({ key, id: key.split('/').at(-1), get: async () => snapshot(key) });
  const query = (name, filters = [], limit = Infinity) => ({ doc: id => ref(`${name}/${id || `generated${++sequence}`}`),
    where: (key, op, value) => { assert.equal(op, '=='); return query(name, [...filters, [key, value]], limit); },
    limit: value => query(name, filters, value), get: async () => {
      const docs = [...records.keys()].filter(key => key.startsWith(`${name}/`) && key.split('/').length === 2 &&
        filters.every(([field, value]) => records.get(key)[field] === value)).slice(0, limit).map(snapshot);
      return { docs, empty: docs.length === 0 };
    } });
  let queue = Promise.resolve();
  const db = { collection: query, runTransaction: callback => {
    const result = queue.then(async () => {
      const writes = [];
      const value = await callback({ get: async document => { assert.equal(writes.length, 0, 'Firestore reads must precede writes'); return document.get(); },
        set: (document, value) => writes.push({ key: document.key, value: structuredClone(value) }),
        update: (document, value) => writes.push({ key: document.key, value: { ...records.get(document.key), ...structuredClone(value) } }),
        delete: document => writes.push({ key: document.key, remove: true }) });
      const failure = state.failCommit; state.failCommit = null;
      if (failure === 'before') throw new Error('Commit unavailable');
      const isResult = writes.some(write => write.key.startsWith('eventParticipationOperations/') && write.value?.recipients?.some(recipient => recipient.state === 'sent'));
      if (isResult && state.failResultCommit) { state.failResultCommit = false; throw new Error('Result commit unavailable'); }
      for (const write of writes) { if (write.remove) records.delete(write.key); else records.set(write.key, write.value); }
      if (failure === 'after') throw new Error('Commit response lost');
      return value;
    }); queue = result.catch(() => {}); return result;
  } };
  const firestore = () => db;
  firestore.FieldValue = { serverTimestamp: () => 'server-time' };
  firestore.Timestamp = { fromMillis: value => ({ seconds: value / 1000 }) };
  const admin = { firestore, auth: () => ({ verifyIdToken: async (token, revoked) => {
    assert.equal(revoked, true); if (state.authError || !records.has(`users/${token}`)) throw new Error('Invalid token');
    return { uid: token, email: records.get(`users/${token}`).email };
  } }) };
  const sender = { sendEmail: params => ({ promise: async () => {
    calls.push(structuredClone(params)); await state.mailGate;
    assert.ok([...records.keys()].some(key => key.startsWith('eventParticipationOperations/')), 'persist before sending');
    if (state.sendError) throw state.sendError;
    return { MessageId: 'accepted' };
  } }) };
  const s3 = { putObject: params => ({ promise: async () => {
    storageCalls.push(params);
    if (state.storageError) throw state.storageError;
    objects.set(params.Key, Buffer.from(params.Body)); return {};
  } }) };
  const handler = createHandler({ admin, sender, s3, now: () => state.now, wait: async () => {} });
  const request = async (body, token = 'alice') => {
    let status = 200, result;
    const res = { status(value) { status = value; return res; }, json(value) { result = structuredClone(value); return res; } };
    await handler({ headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status, body: result };
  };
  const operation = (action, data = {}) => ({ action, eventId: 'event1', operationId: `op${++sequence}`, confirmed: true, ...data });
  const join = (token = 'alice', data = {}) => request(operation('join', { expectedRevision: 1, notes: '', ...data }), token);
  const entry = (uid = 'alice') => [...records.values()].find(value => value.eventId === 'event1' && value.uid === uid && value.status);
  const edit = (patch = {}) => {
    const current = records.get('companyEvents/event1');
    return { title: current.title, description: current.description, location: current.location, tag: current.tag,
      status: current.status, isAllDay: current.isAllDay, startAtMs: current.startAt.seconds * 1000, endAtMs: current.endAt?.seconds * 1000 || null,
      startDate: current.startDate, endDate: current.endDate, participation: current.participation, cover: current.cover, ...patch };
  };
  return { records, calls, state, request, operation, join, entry, edit, event, objects, storageCalls };
};
