const test = require('node:test');
const assert = require('node:assert/strict');
const setup = require('./helpers/broadcastHarness.cjs');
const renderer = require('../docs/backend/Backend Str/Main/routes/broadcastEmailTemplate');

async function compose(api, overrides = {}, id = 'message-1', revision = 0) {
  const draft = { ...api.draft({ preheader: '', ...overrides }), id, revision };
  const preview = await api.preview(draft);
  assert.equal(preview.status, 200);
  return { draft, preview: preview.body, body: { action: 'sendBroadcast', draftId: id, revision,
    draft, confirmed: true, audienceFingerprint: preview.body.audience.fingerprint } };
}

async function group(api, users = ['alice', 'bob']) {
  await api.request({ action: 'saveBroadcastGroup', group: {
    id: 'test-group', name: 'Two test accounts', description: '', userIds: users, revision: 0,
  } });
  return { mode: 'selected', groupIds: ['test-group'], userIds: [] };
}

test('a confirmed new message sends only to its two-account group without a draft or self-test', async () => {
  const api = setup();
  const message = await compose(api, { audience: await group(api) });
  assert.equal(api.data.has('broadcastDrafts/message-1'), false);
  const started = await api.request(message.body);
  assert.equal(started.status, 200);
  assert.equal(started.body.isTest, false);
  assert.equal(started.body.eligibleEmails, 2);
  assert.equal(api.calls.length, 0);
  assert.equal((await api.process(started.body.id)).body.sent, 2);
  assert.deepEqual(api.calls.map(call => call.Destination.ToAddresses[0]).sort(), ['alice@example.test', 'bob@example.test']);
  assert.ok(api.calls.every(call => call.Message.Subject.Data === message.draft.subject));
  assert.ok(api.calls.every(call => call.Message.Body.Html.Data === message.preview.html));
  assert.equal([...api.data.keys()].some(key => key.startsWith('companyEvents/')), false);
});

test('direct sending still requires authorization and explicit confirmation', async () => {
  const api = setup();
  const { body } = await compose(api);
  assert.equal((await api.request(body, null)).status, 401);
  assert.equal((await api.request(body, 'alice')).status, 403);
  for (const confirmed of [false, undefined, 'true']) {
    assert.equal((await api.request({ ...body, confirmed })).status, 400);
  }
  assert.equal(api.data.has('bulkEmailJobs/broadcast_message-1'), false);
  assert.equal(api.calls.length, 0);
});

test('direct sends recover repeated clicks or lost responses without another job or delivery', async () => {
  const api = setup();
  const { body } = await compose(api);
  const results = await Promise.all([api.request(body), api.request(body)]);
  assert.ok(results.every(result => result.status === 200));
  assert.equal(results[0].body.id, results[1].body.id);
  await api.process(results[0].body.id);
  assert.equal(api.calls.length, 3);
  await api.request(body);
  await api.process(results[0].body.id);
  assert.equal(api.calls.length, 3);
  const changed = await compose(api, { subject: 'Another message' });
  assert.equal((await api.request(changed.body)).status, 409);
});

test('changed membership, changed content and empty audiences cannot bypass the reviewed preview', async () => {
  const api = setup();
  const selection = await group(api);
  const { body } = await compose(api, { audience: selection });
  api.data.get('broadcastGroups/test-group').userIds = ['alice'];
  assert.equal((await api.request(body)).status, 409);
  const changed = await compose(api, { audience: selection });
  assert.equal((await api.request({ ...changed.body, draft: { ...changed.draft, heading: 'Changed after review' } })).status, 409);
  const empty = await compose(api, { audience: { mode: 'selected', groupIds: [], userIds: [] } });
  assert.equal((await api.request(empty.body)).status, 400);
  assert.equal(api.data.has('broadcastDrafts/message-1'), false);
  assert.equal(api.calls.length, 0);
});

test('saving for later is optional and edited saved messages can be sent without another manual save', async () => {
  const api = setup();
  const saved = (await api.save()).body.draft;
  const message = await compose(api, { subject: 'Edited, ready to send' }, saved.id, saved.revision);
  const started = await api.request(message.body);
  assert.equal(started.status, 200);
  assert.equal(api.data.get(`broadcastDrafts/${saved.id}`).subject, 'Edited, ready to send');
  assert.equal(api.data.get(`broadcastDrafts/${saved.id}`).revision, 2);
  const stale = await compose(api, {}, 'stale-message');
  await api.save({ subject: 'Another admin saved' }, stale.draft.id);
  assert.equal((await api.request(stale.body)).status, 409);
  assert.equal(api.data.has('bulkEmailJobs/broadcast_stale-message'), false);
});

test('deleted jobs and archived messages cannot be silently recreated by the direct sender', async () => {
  const api = setup();
  const { body } = await compose(api);
  const started = (await api.request(body)).body;
  api.data.delete(`bulkEmailJobs/${started.id}`);
  assert.equal((await api.request(body)).status, 409);
  const saved = (await api.save({}, 'archived')).body.draft;
  const archived = await compose(api, {}, saved.id, saved.revision);
  await api.request({ action: 'archiveBroadcastDraft', draftId: saved.id });
  assert.equal((await api.request(archived.body)).status, 409);
  assert.equal(api.calls.length, 0);
});

test('a direct send retains content limits and cannot accept unsafe content', async () => {
  const api = setup();
  const { body } = await compose(api);
  for (const draft of [{ ...body.draft, subject: '' }, { ...body.draft, blocks: [] },
    { ...body.draft, blocks: [{ id: 'x', type: 'button', label: 'Unsafe', url: 'javascript:alert(1)' }] }]) {
    assert.equal((await api.request({ ...body, draft })).status, 400);
  }
  assert.equal(api.calls.length, 0);
});

test('more than 500 resolved recipients are rejected before storing or sending', async () => {
  const api = setup();
  for (let i = 0; i < 501; i++) api.data.set(`users/extra-${i}`, {
    email: `extra-${i}@example.test`, isActive: true, emailVerified: true,
  });
  const { body } = await compose(api);
  assert.equal((await api.request(body)).status, 400);
  assert.equal(api.data.has('bulkEmailJobs/broadcast_message-1'), false);
  assert.equal(api.data.has('broadcastDrafts/message-1'), false);
  assert.equal(api.calls.length, 0);
});

test('the new email has a white unboxed layout, neutral text and automatic inbox snippet', () => {
  const api = setup();
  const email = renderer.renderBroadcastEmail(api.draft({ preheader: '', blocks: [
    { id: 'p', type: 'paragraph', text: 'A useful update.\nFresh information.' },
  ] }));
  assert.equal(email.templateVersion, 'caribbean-goods-v3');
  assert.doesNotMatch(email.html, /#f2f6f3|#eaf2ec|#263c31|#80621b/);
  assert.match(email.html, /<body bgcolor="#ffffff"/);
  assert.match(email.html, /color:#343a37/);
  assert.match(email.html, /name="color-scheme" content="light only"/);
  assert.match(email.html, /@media screen and \(max-width:480px\)/);
  assert.match(email.html, /mso-hide:all;">A useful update\. Fresh information\.<\/div>/);
  assert.match(email.html, /alt="Caribbean Goods logo"/);
  assert.match(email.html, /width="64" height="4" bgcolor="#19462b"/);
});
