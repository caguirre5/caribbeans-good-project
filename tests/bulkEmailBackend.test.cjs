const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const source = fs.readFileSync(path.join(__dirname, '../docs/backend/Backend Str/Main/routes/bulkEmailSender.js'), 'utf8');
const message = { action: 'start', jobId: 'job-1', subject: 'Announcement', html: '<p>Hello</p>' };
const user = email => ({ email, isActive: true, emailVerified: true, roles: ['member'] });

function setup({ withSdk = false } = {}) {
  const data = new Map([
    ['users/admin', { isActive: true, roles: ['admin'] }],
    ['users/alice', user('alice@example.test')], ['users/bob', user('bob@example.test')],
  ]);
  const calls = [];
  const state = { now: 0, errors: {}, quota: { Max24HourSend: 1000, SentLast24Hours: 0, MaxSendRate: 10 },
    quotaError: false, lostCommit: null, onSend: null };
  const snapshot = key => ({ id: key.split('/').at(-1), exists: data.has(key), data: () => structuredClone(data.get(key)) });
  const ref = key => ({ key, get: async () => snapshot(key) });
  function collection(name) {
    const api = { doc: id => ref(`${name}/${id}`), orderBy: () => api, limit: () => api, get: async () => {
      const docs = [...data.keys()].filter(key => key.startsWith(`${name}/`) && key.split('/').length === 2).map(snapshot);
      return { docs, size: docs.length, forEach: callback => docs.forEach(callback) };
    } };
    return api;
  }
  let queue = Promise.resolve();
  const db = { collection, runTransaction: callback => {
    const run = queue.then(async () => {
      const writes = [];
      const result = await callback({ get: document => document.get(),
        set: (document, value, options) => writes.push({ document, value, merge: options?.merge }),
        update: (document, value) => writes.push({ document, value, merge: true }),
      });
      const accepted = writes.some(write => Object.entries(write.value).some(([key, value]) => key.startsWith('recipients.') && value.state === 'sent'));
      const fail = accepted && state.lostCommit;
      if (fail) state.lostCommit = null;
      if (fail === 'before') throw new Error('Commit unavailable');
      for (const { document, value, merge } of writes) {
        const next = merge ? structuredClone(data.get(document.key) || {}) : {};
        for (const [key, item] of Object.entries(value)) {
          const parts = key.split('.');
          let target = next;
          for (const part of parts.slice(0, -1)) target = target[part] ||= {};
          target[parts.at(-1)] = structuredClone(item);
        }
        data.set(document.key, next);
      }
      if (fail === 'after') throw new Error('Commit response lost');
      return result;
    });
    queue = run.catch(() => {});
    return run;
  } };
  const sender = {
    getSendQuota: () => ({ promise: async () => {
      if (state.quotaError) throw new Error('Quota permission unavailable');
      return state.quota;
    } }),
    sendEmail: params => ({ promise: async () => {
      const email = params.Destination.ToAddresses[0];
      calls.push({ email, at: state.now, params });
      await state.onSend?.(email);
      if (state.errors[email]) throw state.errors[email];
      return { MessageId: `message-${calls.length}` };
    } }),
  };
  const admin = { firestore: () => db, auth: () => ({ verifyIdToken: async (token, revoked) => {
    assert.equal(revoked, true);
    if (!data.has(`users/${token}`)) throw new Error('Invalid token');
    return { uid: token };
  } }) };
  const module = { exports: {} };
  vm.runInNewContext(source, { module, Buffer, setTimeout, console: { warn() {}, error() {} },
    require: name => {
      if (name === 'node:crypto') return crypto;
      if (name === './broadcastManager') return require('../docs/backend/Backend Str/Main/routes/broadcastManager');
      if (name === './eventAudience') return require('../docs/backend/Backend Str/Main/routes/eventAudience');
      if (name === 'aws-sdk') return { SES: class { constructor(options) { state.clientConfig = options; return sender; } } };
      throw new Error(`Unexpected dependency: ${name}`);
    } });
  const handler = module.exports({ admin, sender: withSdk ? undefined : sender,
    ses: { config: { region: 'eu-west-2', credentials: {} }, endpoint: 'https://email.example.test' },
    now: () => state.now, wait: async ms => { state.now += ms; } });
  const request = async (body, token = 'admin') => {
    let status = 200;
    let result;
    const res = { status: value => { status = value; return res; }, json: value => { result = structuredClone(value); return res; } };
    await handler({ headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
    return { status, body: result };
  };
  return { data, calls, state, request, start: (patch = {}) => request({ ...message, ...patch }),
    process: (jobId = 'job-1') => request({ action: 'process', jobId }),
    retry: () => request({ action: 'retry', jobId: 'job-1' }) };
}

test('authorization blocks missing, invalid, non-admin and inactive sessions without sending', async () => {
  for (const [token, code] of [[null, 401], ['invalid', 401], ['alice', 403], ['inactive', 403]]) {
    const api = setup();
    api.data.set('users/inactive', { roles: ['admin'], isActive: false });
    assert.equal((await api.request(message, token)).status, code);
    assert.equal(api.calls.length, 0);
    assert.equal([...api.data.keys()].some(key => key.startsWith('bulkEmailJobs/')), false);
  }
});

test('start snapshots eligible unique recipients without sending; IDs freeze the message', async () => {
  const api = setup();
  api.data.set('users/duplicate', user(' ALICE@example.test '));
  api.data.set('users/inactive', { ...user('inactive@example.test'), isActive: false });
  api.data.set('users/unverified', { ...user('unverified@example.test'), emailVerified: false });
  api.data.set('users/disabled', { ...user('disabled@example.test'), disabled: true });
  const result = await api.start();
  assert.equal(result.body.eligibleEmails, 2);
  assert.equal(api.calls.length, 0);
  assert.equal((await api.start()).status, 200);
  assert.equal((await api.start({ html: '<p>Changed</p>' })).status, 409);
});

test('processing sends separate messages at a paced rate and never resends accepted recipients', async () => {
  const api = setup();
  await api.start();
  const result = await api.process();
  assert.equal(result.body.sent, 2);
  assert.equal(result.body.pending, 0);
  assert.equal(result.body.status, 'completed');
  assert.ok(api.calls[1].at - api.calls[0].at >= 1000);
  assert.equal(api.calls[0].params.Destination.ToAddresses.length, 1);
  await api.process(); await api.retry();
  assert.equal(api.calls.length, 2);
});

test('only the bulk sender disables automatic SDK retries and bounds network timeouts', async () => {
  const api = setup({ withSdk: true });
  await api.start();
  assert.equal(api.state.clientConfig, undefined);
  await api.process();
  assert.equal(api.state.clientConfig.maxRetries, 0);
  assert.equal(api.state.clientConfig.httpOptions.timeout, 8000);
});

test('batches stop at five recipients and can be resumed', async () => {
  const api = setup();
  for (let i = 0; i < 5; i++) api.data.set(`users/extra-${i}`, user(`extra-${i}@example.test`));
  await api.start();
  const first = await api.process();
  assert.equal(first.body.sent, 5);
  assert.equal(first.body.pending, 2);
  assert.equal((await api.process()).body.sent, 7);
  assert.equal(new Set(api.calls.map(call => call.email)).size, 7);
});

test('only confirmed rejections are retried, while network outcomes remain uncertain', async () => {
  const api = setup();
  api.state.errors['alice@example.test'] = Object.assign(new Error('Throttled'), { code: 'Throttling' });
  api.state.errors['bob@example.test'] = Object.assign(new Error('Lost response'), { code: 'NetworkingError' });
  await api.start();
  const result = await api.process();
  assert.equal(result.body.failed, 1);
  assert.equal(result.body.unknown, 1);
  delete api.state.errors['alice@example.test'];
  const retry = await api.retry();
  assert.equal(retry.body.sent, 1);
  assert.equal(retry.body.unknown, 1);
  assert.equal(api.calls.filter(call => call.email === 'bob@example.test').length, 1);
});

test('lost result commits never cause a second send, before or after persistence', async () => {
  for (const failure of ['before', 'after']) {
    const api = setup();
    api.data.delete('users/bob');
    await api.start();
    api.state.lostCommit = failure;
    assert.equal((await api.process()).status, 500);
    const result = await api.process();
    assert.equal(api.calls.length, 1);
    assert.equal(result.body.unknown, failure === 'before' ? 1 : 0);
    assert.equal(result.body.sent, failure === 'after' ? 1 : 0);
  }
});

test('quota exhaustion leaves recipients pending and quota lookup failure falls back conservatively', async () => {
  const api = setup();
  await api.start();
  api.state.quota.SentLast24Hours = 1000;
  assert.equal((await api.process()).status, 429);
  assert.equal(api.calls.length, 0);
  api.state.quotaError = true;
  assert.equal((await api.process()).body.sent, 2);
  assert.ok(api.calls[1].at - api.calls[0].at >= 1000);
});

test('accounts that become ineligible are skipped, and new accounts are not added to an existing send', async () => {
  const api = setup();
  await api.start();
  api.data.get('users/alice').disabled = true;
  api.data.set('users/new', user('new@example.test'));
  const result = await api.process();
  assert.equal(result.body.skipped, 1);
  assert.equal(result.body.sent, 1);
  assert.equal(result.body.eligibleEmails, 2);
  assert.equal(api.calls[0].email, 'bob@example.test');
});

test('concurrent processors cannot send the same recipient twice', async () => {
  const api = setup();
  await api.start();
  let release;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  api.state.onSend = async () => { started(); await held; };
  const first = api.process();
  await ready;
  const second = await api.process();
  assert.equal(second.status, 202);
  assert.equal(second.body.busy, true);
  assert.equal(api.calls.length, 1);
  release(); await first;
  assert.equal(api.calls.length, 2);
});

test('publishing uses one stable job and cancelled events cannot continue sending', async () => {
  const api = setup();
  api.data.set('companyEvents/event-1', { status: 'draft' });
  const payload = { purpose: 'event_publish', eventId: 'event-1', jobId: 'publish_event-1' };
  assert.equal((await api.start(payload)).status, 200);
  assert.equal((await api.start(payload)).status, 200);
  assert.equal((await api.start({ ...payload, jobId: 'different' })).status, 400);
  api.data.get('companyEvents/event-1').status = 'cancelled';
  assert.equal((await api.process(payload.jobId)).status, 409);
  assert.equal(api.calls.length, 0);
});

test('event email jobs snapshot only invited recipients without sending on start', async () => {
  const api = setup();
  api.data.set('companyEvents/event-1', { status: 'draft', audience: { mode: 'invited', userIds: ['alice'] } });
  const start = await api.start({ purpose: 'event_publish', eventId: 'event-1', jobId: 'publish_event-1' });
  assert.equal(start.status, 200);
  assert.equal(start.body.eligibleEmails, 1);
  assert.equal(start.body.audienceLabel, 'Invited portal accounts');
  assert.equal(api.calls.length, 0);
  assert.equal((await api.process('publish_event-1')).status, 200);
  assert.deepEqual(api.calls.map(call => call.email), ['alice@example.test']);
});

test('a queued event reminder rechecks visibility before sending to each account', async () => {
  const api = setup();
  api.data.set('companyEvents/event-1', { status: 'published' });
  const start = await api.start({ purpose: 'event_reminder', eventId: 'event-1' });
  assert.equal(start.body.eligibleEmails, 2);
  api.data.get('companyEvents/event-1').audience = { mode: 'invited', userIds: ['alice'] };
  const sent = await api.process();
  assert.equal(sent.body.skipped, 1);
  assert.deepEqual(api.calls.map(call => call.email), ['alice@example.test']);
});

test('history returns counts and issues without HTML or the internal recipient registry', async () => {
  const api = setup();
  await api.start(); await api.process();
  const history = await api.request({ action: 'list' });
  assert.equal(history.body.jobs.length, 1);
  assert.equal(history.body.jobs[0].sent, 2);
  assert.equal(history.body.jobs[0].html, undefined);
  assert.equal(history.body.jobs[0].recipients, undefined);
});

test('malformed inputs and audiences above the initial bound do not create sends', async () => {
  const api = setup();
  assert.equal((await api.start({ subject: 'Bad\nsubject' })).status, 400);
  assert.equal((await api.start({ jobId: '../other' })).status, 400);
  for (let i = 0; i < 501; i++) api.data.set(`users/large-${i}`, user(`large-${i}@example.test`));
  assert.equal((await api.start()).status, 400);
  assert.equal(api.calls.length, 0);
});
