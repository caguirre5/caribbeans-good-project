const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const setup = require('./helpers/broadcastHarness.cjs');
const renderer = require('../docs/backend/Backend Str/Main/routes/broadcastEmailTemplate');

test('the standard provides branded, escaped HTML and matching plain text without accepting raw HTML', () => {
  const api = setup();
  const result = renderer.renderBroadcastEmail(api.draft({ heading: '<script>bad()</script>', blocks: [
    { id: 'p1', type: 'paragraph', text: '<b>Not raw HTML</b>\nSecond line' },
    { id: 'list1', type: 'list', items: ['First item', 'Second item'] },
    { id: 'button1', type: 'button', label: 'Open portal', url: 'https://www.caribbeangoods.co.uk/Portal' },
  ] }));
  assert.equal(result.templateVersion, 'caribbean-goods-v3');
  assert.match(result.html, /green_logo_icon\.png/);
  assert.match(result.html, /#19462b/);
  assert.match(result.html, /table-layout:fixed/);
  assert.match(result.html, /&lt;script&gt;/);
  assert.doesNotMatch(result.html, /<script>/);
  assert.match(result.text, /- First item/);
  assert.match(result.text, /Open portal: https:/);
});

test('unsafe links, private order images and unknown blocks are rejected before sending', async () => {
  const api = setup();
  for (const block of [
    { id: 'x', type: 'button', label: 'Open', url: 'javascript:alert(1)' },
    { id: 'x', type: 'image', alt: 'Private', url: 'https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/OrderPhotos/private.jpg' },
    { id: 'x', type: 'image', alt: 'External', url: 'https://untrusted.example.test/image.png' },
    { id: 'x', type: 'html', html: '<script>bad()</script>' },
  ]) {
    assert.equal((await api.save({ blocks: [block] })).status, 400);
  }
  assert.equal(api.calls.length, 0);
});

test('admin-only draft, group and preview actions never send mail', async () => {
  const api = setup();
  for (const action of ['broadcastData', 'saveBroadcastDraft', 'saveBroadcastGroup', 'previewBroadcast']) {
    assert.equal((await api.request({ action }, null)).status, 401);
    assert.equal((await api.request({ action }, 'alice')).status, 403);
  }
  const info = await api.request({ action: 'info' });
  assert.ok(info.body.capabilities.includes('broadcasts-v1'));
  const saved = await api.save();
  assert.equal(saved.body.draft.revision, 1);
  assert.equal((await api.preview(saved.body.draft)).status, 200);
  assert.equal(api.calls.length, 0);
});

test('empty content can be saved as a draft, but cannot be previewed or tested for sending', async () => {
  const api = setup();
  const saved = await api.save({ subject: '', heading: '', blocks: [{ id: 'p', type: 'paragraph', text: '' }] });
  assert.equal(saved.status, 200);
  assert.equal((await api.preview(saved.body.draft)).status, 400);
  assert.equal((await api.testSend(saved.body.draft)).status, 400);
  assert.equal(api.calls.length, 0);
});

test('recipient groups are separate from access groups and use revision checks', async () => {
  const api = setup();
  const group = { id: 'mailing-1', name: 'Glasgow roasters', description: '', revision: 0, userIds: ['alice', 'bob'] };
  assert.equal((await api.request({ action: 'saveBroadcastGroup', group })).status, 200);
  assert.equal((await api.request({ action: 'saveBroadcastGroup', group })).status, 409);
  assert.deepEqual(api.data.get('users/alice').groups, ['exclusive-coffee']);
  assert.equal(api.data.has('groups/mailing-1'), false);
  assert.equal(api.data.get('broadcastGroups/mailing-1').userIds.length, 2);
});

test('selected audiences combine groups and individual accounts without fallback or duplicate emails', async () => {
  const api = setup();
  api.data.set('users/bob-copy', { ...api.data.get('users/bob') });
  api.data.set('users/inactive', { email: 'inactive@example.test', isActive: false, emailVerified: true });
  await api.request({ action: 'saveBroadcastGroup', group: { id: 'g1', name: 'Roasters', description: '', revision: 0, userIds: ['alice', 'bob'] } });
  const saved = (await api.save({ audience: { mode: 'selected', groupIds: ['g1'], userIds: ['bob-copy', 'inactive'] } })).body.draft;
  const preview = await api.preview(saved);
  assert.equal(preview.body.audience.count, 2);
  assert.equal(preview.body.audience.totalSelected, 4);
  assert.equal(preview.body.audience.excluded, 2);
  const empty = await api.preview({ ...saved, audience: { mode: 'selected', groupIds: [], userIds: [] } });
  assert.equal(empty.body.audience.count, 0);
});

test('test sends ignore supplied destinations and target only the initiating verified admin', async () => {
  const api = setup();
  api.data.get('users/admin').email = 'wrong-directory-email@example.test';
  const saved = (await api.save()).body.draft;
  const tested = await api.testSend(saved);
  assert.equal(tested.status, 200);
  assert.equal(tested.body.sent, 1);
  assert.equal(tested.body.isTest, true);
  assert.deepEqual(api.calls[0].Destination.ToAddresses, ['admin@example.test']);
  assert.match(api.calls[0].Message.Subject.Data, /^\[TEST\]/);
  assert.ok(api.calls[0].Message.Body.Text.Data);
  assert.equal([...api.data.keys()].some(key => key.startsWith('companyEvents/')), false);
});

test('unverified admin email and failed tests cannot authorize a live broadcast', async () => {
  const api = setup();
  const saved = (await api.save()).body.draft;
  api.state.auth.admin.emailVerified = false;
  assert.equal((await api.testSend(saved)).status, 400);
  assert.equal(api.calls.length, 0);
  api.state.auth.admin.emailVerified = true;
  api.state.errors['admin@example.test'] = Object.assign(new Error('Lost response'), { code: 'NetworkingError' });
  const tested = (await api.testSend(saved)).body;
  const previewed = (await api.preview(saved)).body;
  assert.equal(tested.unknown, 1);
  assert.equal((await api.start(saved, previewed, tested)).status, 400);
  assert.equal(api.calls.length, 1);
});

test('live sends require a successful test from the same admin and same saved revision', async () => {
  const api = setup();
  const saved = (await api.save()).body.draft;
  const previewed = (await api.preview(saved)).body;
  assert.equal((await api.start(saved, previewed, { id: 'missing-test' })).status, 400);
  const tested = (await api.testSend(saved)).body;
  const edited = (await api.save({ subject: 'Changed message' }, saved.id, saved.revision)).body.draft;
  const changedPreview = (await api.preview(edited)).body;
  assert.equal((await api.start(edited, changedPreview, tested)).status, 400);
  assert.equal(api.calls.length, 1);
});

test('another administrator cannot supply their own test as approval for the current sender', async () => {
  const api = setup();
  api.data.set('users/second-admin', { email: 'second@example.test', isActive: true, emailVerified: true, roles: ['admin'] });
  api.state.auth['second-admin'] = { email: 'second@example.test', emailVerified: true, disabled: false };
  const saved = (await api.save()).body.draft;
  const previewed = (await api.preview(saved)).body;
  const tested = (await api.testSend(saved, 'second-request', 'second-admin')).body;
  assert.equal(tested.sent, 1);
  assert.equal((await api.start(saved, previewed, tested)).status, 400);
  assert.equal(api.calls.length, 1);
});

test('changes to group membership invalidate the reviewed audience before a live send', async () => {
  const api = setup();
  await api.request({ action: 'saveBroadcastGroup', group: { id: 'g1', name: 'Roasters', description: '', revision: 0, userIds: ['alice', 'bob'] } });
  const saved = (await api.save({ audience: { mode: 'selected', groupIds: ['g1'], userIds: [] } })).body.draft;
  const previewed = (await api.preview(saved)).body;
  const tested = (await api.testSend(saved)).body;
  api.data.get('broadcastGroups/g1').userIds = ['alice'];
  assert.equal((await api.start(saved, previewed, tested)).status, 409);
  assert.equal(api.calls.length, 1);
});

test('a test for different rendered content cannot authorize the current email standard', async () => {
  const api = setup();
  const saved = (await api.save()).body.draft;
  const previewed = (await api.preview(saved)).body;
  const tested = (await api.testSend(saved)).body;
  api.data.get(`bulkEmailJobs/${tested.id}`).html = '<p>An older layout</p>';
  assert.equal((await api.start(saved, previewed, tested)).status, 400);
  assert.equal(api.calls.length, 1);
});

test('a live broadcast freezes content and audience, uses the preview HTML, and does not create an event', async () => {
  const api = setup();
  await api.request({ action: 'saveBroadcastGroup', group: { id: 'g1', name: 'Roasters', description: '', revision: 0, userIds: ['alice', 'bob'] } });
  const saved = (await api.save({ audience: { mode: 'selected', groupIds: ['g1'], userIds: [] } })).body.draft;
  const previewed = (await api.preview(saved)).body;
  const tested = (await api.testSend(saved)).body;
  const started = await api.start(saved, previewed, tested);
  assert.equal(started.status, 200);
  assert.equal(started.body.eligibleEmails, 2);
  assert.equal(api.calls.length, 1);
  assert.equal((await api.save({}, saved.id, saved.revision)).status, 409);
  await api.request({ action: 'deleteBroadcastGroup', groupId: 'g1' });
  const frozen = await api.preview({ ...saved, heading: 'Cannot overwrite this preview' });
  assert.equal(frozen.body.html, previewed.html);
  assert.equal(frozen.body.audience.count, 2);
  assert.equal((await api.process(started.body.id)).body.sent, 2);
  assert.equal(api.calls[1].Message.Body.Html.Data, previewed.html);
  await api.start(saved, previewed, tested);
  await api.process(started.body.id);
  assert.equal(api.calls.length, 3);
  assert.equal([...api.data.keys()].some(key => key.startsWith('companyEvents/')), false);
});

test('test request IDs are idempotent and cannot be reused for a different draft version', async () => {
  const api = setup();
  const saved = (await api.save()).body.draft;
  await api.testSend(saved);
  await api.testSend(saved);
  assert.equal(api.calls.length, 1);
  const next = (await api.save({ heading: 'Updated heading' }, saved.id, saved.revision)).body.draft;
  assert.equal((await api.testSend(next)).status, 409);
});

test('removing a saved send cannot recreate it and accidentally resend its recipients', async () => {
  const api = setup();
  const saved = (await api.save()).body.draft;
  const previewed = (await api.preview(saved)).body;
  const tested = (await api.testSend(saved)).body;
  const started = (await api.start(saved, previewed, tested)).body;
  api.data.delete(`bulkEmailJobs/${started.id}`);
  assert.equal((await api.start(saved, previewed, tested)).status, 409);
  assert.equal(api.calls.length, 1);
});

test('history pagination can reach older broadcasts without adding a composite index', async () => {
  const api = setup();
  for (let i = 0; i < 12; i++) api.data.set(`bulkEmailJobs/history-${i}`, {
    subject: `Message ${i}`, purpose: 'general', eventId: null, recipients: {}, createdAt: i, updatedAt: i,
    createdBy: 'admin', totalUsers: 0,
  });
  const first = (await api.request({ action: 'list' })).body;
  assert.equal(first.jobs.length, 10);
  assert.ok(first.nextCursor);
  const second = (await api.request({ action: 'list', before: first.nextCursor })).body;
  assert.equal(second.jobs.length, 2);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.jobs, ...second.jobs].map(job => job.id)).size, 12);
});

test('the reusable shell keeps identity and footer independent of message-specific blocks', () => {
  const html = renderer.renderCaribbeanEmailShell({ subject: 'Future template', heading: 'Order update',
    kicker: 'Your account', bodyHTML: '<p>Escaped server-generated content</p>' });
  assert.match(html, /Order update/);
  assert.match(html, /Caribbean Goods/);
  assert.match(html, /info@caribbeangoods.co.uk/);
  assert.doesNotMatch(html, /undefined/);
});

test('the live template matches the approved HTML sample, apart from public asset URLs and the footer year', () => {
  const rendered = renderer.renderBroadcastEmail({ template: 'announcement', subject: 'Testing Message', preheader: '',
    heading: 'This is a test message', blocks: [
      { id: 'intro', type: 'paragraph', text: 'Hi everyone,\n\nThis is a preview of our new email layout. We are using this sample to review the design before sending any messages.' },
      { id: 'more', type: 'paragraph', text: 'The message can include updates, links and images while keeping a simple, consistent presentation.' },
      { id: 'action', type: 'button', label: 'Visit Caribbean Goods', url: 'https://www.caribbeangoods.co.uk' },
    ] });
  const normalize = html => html.replace(/\r\n/g, '\n').replace(/&copy; \d{4} Caribbean Goods/g, '&copy; YEAR Caribbean Goods').trim();
  const sample = fs.readFileSync(path.join(__dirname, '../docs/design/email-template-preview.html'), 'utf8');
  const local = rendered.html.replace('https://www.caribbeangoods.co.uk/green_logo_icon.png', '../../public/green_logo_icon.png')
    .replaceAll('https://www.caribbeangoods.co.uk/email/social/', 'assets/');
  assert.equal(normalize(local), normalize(sample));
});

test('social links have public PNG icons, alternative text and matching plain-text destinations', () => {
  const api = setup();
  const rendered = renderer.renderBroadcastEmail(api.draft());
  for (const [name, file, url] of [
    ['Instagram', 'instagram', 'https://www.instagram.com/caribbeangoods/'],
    ['Facebook', 'facebook', 'https://www.facebook.com/caribbeangoodsuk'],
    ['LinkedIn', 'linkedin', 'https://www.linkedin.com/company/caribbean-goods-ltd/'],
    ['YouTube', 'youtube', 'https://www.youtube.com/@caribbeangoods8639'],
  ]) {
    assert.ok(rendered.html.includes(`href="${url}"`));
    assert.ok(rendered.html.includes(`src="https://www.caribbeangoods.co.uk/email/social/${file}.png" alt="${name}" width="28" height="28"`));
    assert.ok(rendered.text.includes(`${name}: ${url}`));
    const image = fs.readFileSync(path.join(__dirname, `../public/email/social/${file}.png`));
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(image.readUInt32BE(16), 64);
    assert.equal(image.readUInt32BE(20), 64);
    assert.deepEqual(image, fs.readFileSync(path.join(__dirname, `../docs/design/assets/${file}.png`)));
  }
  assert.match(rendered.html, /height="4" bgcolor="#c9d3c0"/);
  assert.doesNotMatch(rendered.html, /<svg|data:image|src="assets\/|src="\.\.\//);
  assert.match(rendered.html, /&copy; \d{4} Caribbean Goods/);
  assert.doesNotMatch(rendered.html, /Unsubscribe|You are subscribed/i);
});

test('already-started sends keep their stored footer instead of receiving a new layout', async () => {
  const api = setup();
  const saved = (await api.save()).body.draft;
  const previewed = (await api.preview(saved)).body;
  const tested = (await api.testSend(saved)).body;
  const started = (await api.start(saved, previewed, tested)).body;
  const stored = api.data.get(`bulkEmailJobs/${started.id}`);
  stored.html = '<html><body>Previously approved footer</body></html>';
  stored.text = 'Previously approved footer';
  stored.templateVersion = 'caribbean-goods-v2';
  const frozen = (await api.preview(saved)).body;
  assert.equal(frozen.html, stored.html);
  assert.equal(frozen.templateVersion, 'caribbean-goods-v2');
  await api.process(started.id);
  assert.ok(api.calls.slice(1).every(call => call.Message.Body.Html.Data === stored.html));
});
