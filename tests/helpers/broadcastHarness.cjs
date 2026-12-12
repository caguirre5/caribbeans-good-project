const createHandler = require('../../docs/backend/Backend Str/Main/routes/bulkEmailSender');

module.exports = function createHarness() {
  const data = new Map([
    ['users/admin', { email: 'admin@example.test', isActive: true, emailVerified: true, roles: ['admin'] }],
    ['users/alice', { email: 'alice@example.test', firstName: 'Alice', isActive: true, emailVerified: true, groups: ['exclusive-coffee'] }],
    ['users/bob', { email: 'bob@example.test', firstName: 'Bob', isActive: true, emailVerified: true }],
  ]);
  const state = { now: 1000, auth: { admin: { email: 'admin@example.test', emailVerified: true, disabled: false } }, errors: {} };
  const calls = [];
  const snap = key => ({ id: key.split('/').at(-1), exists: data.has(key), data: () => structuredClone(data.get(key)) });
  const ref = key => ({ key, get: async () => snap(key),
    update: async patch => { if (!data.has(key)) throw new Error('Not found'); data.set(key, { ...data.get(key), ...structuredClone(patch) }); },
  });
  function collection(name) {
    const options = {};
    const query = { doc: id => ref(`${name}/${id}`),
      orderBy: (field, direction) => { options.order = [field, direction]; return query; },
      limit: count => { options.limit = count; return query; },
      startAfter: cursor => { options.after = cursor.id; return query; },
      get: async () => {
        let docs = [...data.keys()].filter(key => key.startsWith(`${name}/`) && key.split('/').length === 2).map(snap);
        if (options.order) {
          const [field, direction] = options.order;
          const sign = direction === 'desc' ? -1 : 1;
          docs.sort((a, b) => sign * ((a.data()[field] - b.data()[field]) || a.id.localeCompare(b.id)));
        }
        if (options.after) docs = docs.slice(docs.findIndex(doc => doc.id === options.after) + 1);
        if (options.limit) docs = docs.slice(0, options.limit);
        return { docs, size: docs.length, forEach: callback => docs.forEach(callback) };
      },
    };
    return query;
  }
  let queue = Promise.resolve();
  const db = { collection, runTransaction: callback => {
    const run = queue.then(async () => {
      const writes = [];
      const result = await callback({ get: document => document.get(),
        set: (document, value, options) => writes.push([document.key, value, options?.merge]),
        update: (document, value) => writes.push([document.key, value, true]),
      });
      for (const [key, patch, merge] of writes) {
        const target = merge ? structuredClone(data.get(key) || {}) : {};
        for (const [field, value] of Object.entries(patch)) {
          const parts = field.split('.');
          let current = target;
          for (const part of parts.slice(0, -1)) current = current[part] ||= {};
          current[parts.at(-1)] = structuredClone(value);
        }
        data.set(key, target);
      }
      return result;
    });
    queue = run.catch(() => {});
    return run;
  } };
  const handler = createHandler({
    admin: { firestore: () => db, auth: () => ({
      verifyIdToken: async token => { if (!data.has(`users/${token}`)) throw new Error('Invalid token'); return { uid: token }; },
      getUser: async uid => { if (!state.auth[uid]) throw new Error('Missing auth user'); return state.auth[uid]; },
    }) },
    sender: { getSendQuota: () => ({ promise: async () => ({ MaxSendRate: 10, Max24HourSend: 1000, SentLast24Hours: 0 }) }),
      sendEmail: params => ({ promise: async () => {
        calls.push(structuredClone(params));
        const failure = state.errors[params.Destination.ToAddresses[0]];
        if (failure) throw failure;
        return { MessageId: `mock-message-${calls.length}` };
      } }),
    },
    now: () => state.now, wait: async ms => { state.now += ms; },
  });
  const request = async (body, token = 'admin') => {
    let status = 200;
    let result;
    const res = { status: code => { status = code; return res; }, json: body => { result = structuredClone(body); return res; } };
    await handler({ headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status, body: result };
  };
  const draft = overrides => ({ template: 'announcement', subject: 'A portal update', preheader: 'Latest information',
    heading: 'Hello from Caribbean Goods', blocks: [{ id: 'paragraph-1', type: 'paragraph', text: 'A useful update.' }],
    audience: { mode: 'all', groupIds: [], userIds: [] }, ...overrides });
  const save = async (overrides = {}, id = 'draft-1', revision = 0) => request({ action: 'saveBroadcastDraft', draftId: id, revision, draft: draft(overrides) });
  const preview = saved => request({ action: 'previewBroadcast', draft: saved });
  const process = jobId => request({ action: 'process', jobId });
  const testSend = async (saved, id = 'request-1', token = 'admin') => {
    const started = await request({ action: 'sendTestBroadcast', draftId: saved.id, revision: saved.revision,
      testId: id, recipientEmail: 'attacker@example.test' }, token);
    if (started.status !== 200) return started;
    return request({ action: 'process', jobId: started.body.id }, token);
  };
  const start = (saved, previewed, tested, patch = {}) => request({ action: 'startBroadcast', draftId: saved.id,
    revision: saved.revision, audienceFingerprint: previewed.audience.fingerprint, testJobId: tested.id, ...patch });
  return { data, state, calls, request, draft, save, preview, process, testSend, start };
};
