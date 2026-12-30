const test = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./helpers/eventParticipationHarness.cjs');
const service = require('../docs/backend/Backend Str/Main/routes/eventParticipation');

test('old events default to no participation; London all-day dates respect winter, summer and DST boundaries', () => {
  assert.equal(service.configOf().mode, 'none');
  for (const [date, expected] of [['2027-01-02', '2027-01-02T00:00:00Z'], ['2027-07-02', '2027-07-01T23:00:00Z'],
    ['2027-03-28', '2027-03-28T00:00:00Z'], ['2027-10-31', '2027-10-30T23:00:00Z']]) assert.equal(service.londonMidnight(date), Date.parse(expected));
  assert.throws(() => service.londonMidnight('2027-02-31'), /valid event date/);
  assert.throws(() => service.londonMidnight('2027-99-99'), /valid event date/);
});

test('missing, invalid, inactive and disabled sessions cannot participate or send mail', async () => {
  for (const token of [null, 'missing', 'inactive', 'disabled']) {
    const api = harness(); api.records.set('users/inactive', { isActive: false }); api.records.set('users/disabled', { isActive: true, disabled: true });
    assert.ok([401, 403].includes((await api.request(api.operation('join'), token)).status)); assert.equal(api.calls.length, 0);
  }
});

test('ordinary roasters cannot configure events, inspect other participants or process another account operation', async () => {
  const api = harness();
  for (const action of ['save', 'delete', 'review', 'participants', 'operations']) assert.equal((await api.request(api.operation(action, { event: api.edit() }))).status, 403);
  const joined = await api.join();
  assert.equal((await api.request({ action: 'operationStatus', operationId: joined.body.operationId }, 'bob')).status, 403);
});

test('confirmation is explicit and user name, email and ownership are server-derived', async () => {
  const api = harness();
  assert.equal((await api.request(api.operation('join', { expectedRevision: 1, confirmed: false }))).status, 400);
  const result = await api.join('alice', { uid: 'bob', email: 'victim@example.test', name: 'spoof' });
  assert.equal(result.status, 200); assert.equal(api.entry().uid, 'alice'); assert.equal(api.entry().email, 'alice@example.test');
  assert.equal(api.calls[0].Destination.ToAddresses[0], 'alice@example.test');
});

test('automatic registration atomically allocates the last place to only one concurrent roaster', async () => {
  const api = harness(); const results = await Promise.all([api.join('alice'), api.join('bob')]);
  assert.equal(results.filter(result => result.status === 200).length, 1);
  assert.equal(api.records.get('companyEvents/event1').participationCounts.confirmed, 1);
  assert.equal(api.calls.length, 1);
});

test('stable operations and a second join never create a second record, place or email', async () => {
  const api = harness(); const body = api.operation('join', { expectedRevision: 1, notes: '' });
  await Promise.all([api.request(body), api.request(body)]); await api.join();
  assert.equal(api.records.get('companyEvents/event1').participantCount, 1); assert.equal(api.calls.length, 1);
  assert.equal((await api.request({ ...body, notes: 'changed' })).status, 409);
});

test('manual approval does not reserve pending places and concurrent approvals cannot overbook', async () => {
  const api = harness(); api.records.get('companyEvents/event1').participation.approval = 'manual';
  await api.join('alice'); await api.join('bob');
  assert.equal(api.entry().status, 'pending'); assert.equal(api.records.get('companyEvents/event1').participationCounts.confirmed, 0);
  const results = await Promise.all(['alice', 'bob'].map(uid => api.request(api.operation('review', { uid, decision: 'confirmed', reason: '', expectedEntryRevision: 1 }), 'admin')));
  assert.equal(results.filter(result => result.status === 200).length, 1);
  assert.equal(api.records.get('companyEvents/event1').participationCounts.confirmed, 1);
  assert.match(api.calls[0].Message.Body.Text.Data, /do not have a confirmed place/);
  assert.match(api.calls.at(-1).Message.Body.Text.Data, /registration is confirmed/);
});

test('interest is not a reservation and can be withdrawn without commercial inventory changes', async () => {
  const api = harness(); api.records.get('companyEvents/event1').participation.mode = 'interest';
  const inventory = { availableBags: 5, reservedBags: 2 }; api.records.set('inventoryItems/coffee', inventory);
  await api.join(); assert.equal(api.entry().status, 'interested');
  assert.match(api.calls[0].Message.Body.Text.Data, /does not reserve a place/);
  await api.request(api.operation('withdraw', { expectedEntryRevision: 1 }));
  assert.equal(api.entry().status, 'cancelled'); assert.equal(api.records.get('companyEvents/event1').participationCounts.interested, 0);
  assert.deepEqual(api.records.get('inventoryItems/coffee'), inventory);
});

test('a confirmed cancellation releases capacity even after the registration deadline', async () => {
  const api = harness(); await api.join();
  api.records.get('companyEvents/event1').participation.closesAtMs = api.state.now - 1;
  const result = await api.request(api.operation('withdraw', { expectedEntryRevision: 1 }));
  assert.equal(result.status, 200); assert.equal(api.records.get('companyEvents/event1').participationCounts.confirmed, 0);
  api.records.get('companyEvents/event1').participation.closesAtMs = null;
  assert.equal((await api.join('bob')).status, 200);
});

test('drafts, cancelled events, closed windows, deadlines, started events and disabled modes reject new joins', async () => {
  for (const change of [event => event.status = 'draft', event => event.status = 'cancelled', event => event.participation.isOpen = false,
    event => event.participation.closesAtMs = 1, event => event.startAt = { seconds: 1 }, event => event.participation.mode = 'none']) {
    const api = harness(); change(api.records.get('companyEvents/event1'));
    assert.equal((await api.join()).status, 400); assert.equal(api.calls.length, 0);
  }
});

test('stale event reviews and stale participant decisions are rejected without writes', async () => {
  const api = harness(); assert.equal((await api.join('alice', { expectedRevision: 0 })).status, 409);
  api.records.get('companyEvents/event1').participation.approval = 'manual'; await api.join();
  assert.equal((await api.request(api.operation('review', { uid: 'alice', decision: 'confirmed', expectedEntryRevision: 0 }), 'admin')).status, 409);
  assert.equal(api.entry().status, 'pending');
});

test('saving protects capacity, participation mode, history, and pending registrations', async () => {
  const api = harness(); api.records.get('companyEvents/event1').participation.approval = 'manual'; await api.join();
  const save = event => api.request(api.operation('save', { expectedRevision: 1, event }), 'admin');
  assert.equal((await save(api.edit({ participation: { mode: 'none' } }))).status, 400);
  assert.equal((await save(api.edit({ status: 'draft' }))).status, 400);
  assert.equal((await save(api.edit({ participation: { ...api.edit().participation, approval: 'automatic' } }))).status, 200);
  assert.equal(api.entry().status, 'pending');
  assert.equal((await api.request(api.operation('delete', { expectedRevision: 2 }), 'admin')).status, 400);
});

test('new events are drafts, preserve date metadata, and default to no participation', async () => {
  const api = harness();
  const result = await api.request(api.operation('save', { eventId: 'new-event', expectedRevision: 0, event: api.edit({ status: 'published', participation: undefined }) }), 'admin');
  assert.equal(result.status, 200); assert.equal(api.records.get('companyEvents/new-event').status, 'draft');
  assert.equal(api.records.get('companyEvents/new-event').participation.mode, 'none'); assert.equal(api.calls.length, 0);
});

test('event cancellation is retained in My participation, notifies attendees and cannot silently reopen', async () => {
  const api = harness(); await api.join();
  const result = await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ status: 'cancelled' }) }), 'admin');
  assert.equal(result.status, 200); assert.match(api.calls.at(-1).Message.Body.Text.Data, /previous confirmation is no longer valid/);
  const overview = await api.request({ action: 'overview' });
  assert.equal(overview.body.events.length, 0); assert.equal(overview.body.mine[0].event.status, 'cancelled');
  assert.equal((await api.request(api.operation('save', { expectedRevision: 2, event: api.edit({ status: 'published' }) }), 'admin')).status, 400);
});

test('title/date/location updates notify active participants using current details and the approved social shell', async () => {
  const api = harness(); await api.join();
  const result = await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ location: '<New venue>', title: 'Updated cupping' }) }), 'admin');
  assert.equal(result.status, 200);
  const html = api.calls.at(-1).Message.Body.Html.Data;
  assert.match(html, /Event details updated/); assert.match(html, /&lt;New venue&gt;/);
  for (const icon of ['instagram', 'facebook', 'linkedin', 'youtube']) assert.match(html, new RegExp(`/email/social/${icon}\\.png`));
});

test('large event notifications advance in batches without repeating accepted recipients', async () => {
  const api = harness(); api.records.get('companyEvents/event1').participation.capacity = null;
  for (const uid of ['alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace']) await api.join(uid);
  const result = await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ status: 'cancelled' }) }), 'admin');
  assert.equal(result.body.notifications.sent, 5); assert.equal(result.body.notifications.pending, 2);
  const next = await api.request({ action: 'process', operationId: result.body.operationId }, 'admin');
  assert.equal(next.body.notifications.sent, 7); assert.equal(next.body.notifications.pending, 0);
  const count = api.calls.length;
  await api.request({ action: 'process', operationId: result.body.operationId }, 'admin'); assert.equal(api.calls.length, count);
});

test('failed persistence sends nothing, and lost commit responses recover the same saved operation', async () => {
  for (const failure of ['before', 'after']) {
    const api = harness(); api.state.failCommit = failure;
    const body = api.operation('join', { expectedRevision: 1, notes: '' });
    assert.equal((await api.request(body)).status, 500); assert.equal(api.calls.length, 0);
    const check = await api.request({ action: 'operationStatus', operationId: body.operationId });
    assert.equal(check.status, failure === 'before' ? 404 : 200);
    await api.request(body); assert.equal(api.calls.length, 1); assert.equal(api.records.get('companyEvents/event1').participantCount, 1);
  }
});

test('lost email result commits remain unconfirmed and can be reviewed but never automatically resent', async () => {
  const api = harness(); api.state.failResultCommit = true;
  const body = api.operation('join', { expectedRevision: 1, notes: '' });
  assert.equal((await api.request(body)).status, 500); assert.equal(api.calls.length, 1);
  const checked = await api.request({ action: 'operationStatus', operationId: body.operationId });
  assert.equal(checked.body.notifications.sending, 1);
  await api.request({ action: 'process', operationId: body.operationId }); assert.equal(api.calls.length, 1);
  assert.equal((await api.request({ action: 'reviewUnknown', operationId: body.operationId, confirmed: true }, 'admin')).status, 409);
  api.state.now += 120001;
  const reviewed = await api.request({ action: 'reviewUnknown', operationId: body.operationId, confirmed: true }, 'admin');
  assert.equal(reviewed.body.notifications.unknown, 1); assert.equal(api.entry().status, 'confirmed');
  assert.ok([...api.records.values()].some(record => record.action === 'event.participation.reviewUnknown'));
  await api.request({ action: 'process', operationId: body.operationId }, 'admin'); assert.equal(api.calls.length, 1);
});

test('invalid config, deadline and minimum confirmed capacity cannot be saved', async () => {
  for (const config of [{ mode: 'bad' }, { mode: 'registration', approval: 'maybe', isOpen: true },
    { mode: 'registration', approval: 'automatic', capacity: 1.5, isOpen: true },
    { mode: 'registration', approval: 'automatic', capacity: 0, isOpen: true },
    { mode: 'interest', isOpen: true, closesAtMs: -1 }]) {
    const api = harness(); const result = await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ participation: config }) }), 'admin');
    assert.equal(result.status, 400);
  }
  const api = harness(); api.records.get('companyEvents/event1').participation.capacity = 2;
  await api.join('alice'); await api.join('bob');
  assert.equal((await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ participation: { ...api.edit().participation, capacity: 1 } }) }), 'admin')).status, 400);
  assert.equal((await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ participation: { ...api.edit().participation, closesAtMs: api.state.now + 86400001 } }) }), 'admin')).status, 400);
});

test('declined requests are not silently re-created; rejoining after withdrawal preserves the account record', async () => {
  const api = harness(); api.records.get('companyEvents/event1').participation.approval = 'manual';
  await api.join();
  await api.request(api.operation('review', { uid: 'alice', decision: 'declined', reason: 'Please contact us.', expectedEntryRevision: 1 }), 'admin');
  api.state.now += 31000;
  assert.equal((await api.join()).status, 400); assert.equal(api.entry().reason, 'Please contact us.');
  await api.join('bob'); await api.request(api.operation('withdraw', { expectedEntryRevision: 1 }), 'bob');
  assert.equal((await api.join('bob')).status, 400);
  api.state.now += 31000; assert.equal((await api.join('bob')).status, 200);
  assert.equal(api.records.get('companyEvents/event1').participantCount, 2); assert.equal(api.entry('bob').revision, 3);
});

test('rejected mail does not roll back participation or get retried, and audit records are retained', async () => {
  const api = harness(); api.state.sendError = Object.assign(new Error('Rejected'), { code: 'MessageRejected' });
  const result = await api.join();
  assert.equal(result.status, 200); assert.equal(result.body.notifications.failed, 1); assert.equal(api.entry().status, 'confirmed');
  await api.request({ action: 'process', operationId: result.body.operationId }); assert.equal(api.calls.length, 1);
  assert.ok([...api.records.values()].some(value => value.action === 'event.participation.join'));
});

test('participation history keeps its original mode even after every participant withdraws', async () => {
  const api = harness(); await api.join();
  await api.request(api.operation('withdraw', { expectedEntryRevision: 1 }));
  const result = await api.request(api.operation('save', { expectedRevision: 1,
    event: api.edit({ participation: { mode: 'interest', isOpen: true } }) }), 'admin');
  assert.equal(result.status, 400); assert.match(result.body.error, /history/);
  assert.equal(api.records.get('companyEvents/event1').participation.mode, 'registration');
});

test('queued updates skip customers who become inactive or change email before processing', async () => {
  const api = harness(); api.records.get('companyEvents/event1').participation.capacity = null;
  for (const uid of ['alice', 'bob', 'carol', 'dave', 'eve', 'frank', 'grace']) await api.join(uid);
  const result = await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ location: 'New venue' }) }), 'admin');
  assert.equal(result.body.notifications.pending, 2);
  api.records.get('users/frank').isActive = false;
  api.records.get('users/grace').email = 'new-address@example.test';
  const count = api.calls.length;
  const processed = await api.request({ action: 'process', operationId: result.body.operationId }, 'admin');
  assert.equal(processed.body.notifications.skipped, 2); assert.equal(api.calls.length, count);
});

const coverData = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]).toString('base64')}`;
test('cover upload is admin-only, scoped to its event, stored outside Firestore, and replays safely', async () => {
  const api = harness();
  const body = api.operation('save', { expectedRevision: 1, event: api.edit({ cover: { dataUrl: coverData, alt: 'Customers cupping coffee' } }) });
  assert.equal((await api.request(body)).status, 403); assert.equal(api.storageCalls.length, 0);
  const result = await api.request(body, 'admin'); assert.equal(result.status, 200);
  const saved = api.records.get('companyEvents/event1').cover;
  assert.match(saved.fileKey, /^EventCovers\/event1\/[a-f0-9]{64}\.jpg$/);
  assert.equal(saved.alt, 'Customers cupping coffee'); assert.equal(saved.url, `https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/${saved.fileKey}`);
  assert.equal(api.storageCalls[0].ContentType, 'image/jpeg'); assert.equal(saved.dataUrl, undefined);
  assert.equal(JSON.stringify(api.records.get(`eventParticipationOperations/${body.operationId}`)).includes('base64'), false);
  await api.request(body, 'admin'); assert.equal(api.storageCalls.length, 1); assert.equal(api.calls.length, 0);
  assert.deepEqual((await api.request({ action: 'details', eventId: 'event1' })).body.event.cover, saved);
});

test('invalid, oversized, foreign and external covers cannot be attached', async () => {
  const api = harness();
  for (const cover of [{ dataUrl: 'data:image/svg+xml;base64,AAAA' }, { dataUrl: 'data:image/jpeg;base64,AAAA' },
    { dataUrl: 'x'.repeat(2800001) }, { fileKey: `EventCovers/other/${'a'.repeat(64)}.jpg`, url: 'https://example.com/a.jpg' },
    { fileKey: `EventCovers/event1/${'a'.repeat(64)}.jpg`, url: 'https://example.com/a.jpg' }, { dataUrl: coverData, alt: 'a'.repeat(201) }]) {
    const result = await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ cover }) }), 'admin');
    assert.equal(result.status, 400);
  }
  assert.equal(api.storageCalls.length, 0); assert.equal(api.records.get('companyEvents/event1').cover, undefined);
});

test('failed cover uploads never save broken event metadata or send notifications', async () => {
  const api = harness(); await api.join(); const count = api.calls.length;
  api.state.storageError = new Error('Storage unavailable');
  const body = api.operation('save', { expectedRevision: 1, event: api.edit({ location: 'New venue', cover: { dataUrl: coverData, alt: '' } }) });
  assert.equal((await api.request(body, 'admin')).status, 422);
  assert.equal(api.records.get('companyEvents/event1').location, 'Glasgow'); assert.equal(api.calls.length, count);
  assert.equal((await api.request({ action: 'operationStatus', operationId: body.operationId }, 'admin')).status, 404);
  api.state.storageError = null;
  assert.equal((await api.request(body, 'admin')).status, 200); assert.equal(api.objects.size, 1);
});

test('covers survive unrelated legacy edits and can be detached without deleting shared assets or sending emails', async () => {
  const api = harness(); await api.join();
  await api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ cover: { dataUrl: coverData, alt: '' } }) }), 'admin');
  const saved = api.records.get('companyEvents/event1').cover;
  const legacy = api.edit(); delete legacy.cover;
  await api.request(api.operation('save', { expectedRevision: 2, event: legacy }), 'admin');
  assert.deepEqual(api.records.get('companyEvents/event1').cover, saved);
  const count = api.calls.length;
  await api.request(api.operation('save', { expectedRevision: 3, event: api.edit({ cover: null }) }), 'admin');
  assert.equal(api.records.get('companyEvents/event1').cover, null); assert.equal(api.objects.size, 1); assert.equal(api.calls.length, count);
});

const trip = (fields = {}) => ({ showInEvents: false, itinerary: 'Meet producers in the morning', recap: '', recapPublished: false, ...fields });

test('only administrators can search the active account directory; it returns only picker fields', async () => {
  const api = harness();
  api.records.set('users/disabled', { isActive: true, disabled: true });
  api.records.set('users/inactive', { isActive: false });
  api.records.get('users/alice').privateNote = 'Not for the picker';
  assert.equal((await api.request({ action: 'inviteDirectory' })).status, 403);
  const directory = await api.request({ action: 'inviteDirectory' }, 'admin');
  assert.equal(directory.status, 200);
  assert.deepEqual(directory.body.accounts.find(account => account.uid === 'alice'), { uid: 'alice', name: 'alice', email: 'alice@example.test' });
  assert.ok(directory.body.accounts.some(account => account.uid === 'admin'));
  assert.ok(!directory.body.accounts.some(account => ['disabled', 'inactive'].includes(account.uid)));
});

test('private trips use the same invitation for listing, details and registration without disclosing the list', async () => {
  const api = harness();
  const overview = uid => api.request({ action: 'overview' }, uid);
  const details = uid => api.request({ action: 'details', eventId: 'event1' }, uid);
  const save = (expectedRevision, event) => api.request(api.operation('save', { expectedRevision, event }), 'admin');
  assert.equal((await overview('bob')).body.events.length, 1, 'legacy event is visible');
  const audience = { mode: 'invited', userIds: ['alice'] };
  assert.equal((await save(1, api.edit({ trip: trip({ showInEvents: true }), audience }))).status, 200);
  assert.equal(api.calls.length, 0);
  const visible = (await overview('alice')).body.events[0];
  assert.equal(visible.trip.showInEvents, true);
  assert.equal(visible.audience, undefined);
  assert.equal((await details('alice')).body.event.audience, undefined);
  assert.deepEqual((await overview('bob')).body.events, []);
  assert.equal((await details('bob')).status, 404);
  assert.equal((await api.join('bob', { expectedRevision: 2 })).status, 404);
  assert.equal(api.calls.length, 0);
  assert.equal((await save(2, api.edit())).status, 200, 'an older editor can update other fields');
  assert.deepEqual(api.records.get('companyEvents/event1').audience, audience);
  assert.equal((await api.join('alice', { expectedRevision: 3 })).status, 200);
  assert.equal((await save(3, api.edit({ audience: { mode: 'all' } }))).status, 200);
  assert.equal((await details('bob')).status, 200);
  assert.equal(api.calls.length, 1);
});

test('invalid invitees are rejected and an active participant cannot be removed silently', async () => {
  const api = harness();
  api.records.set('users/inactive', { isActive: false });
  api.records.set('users/disabled', { isActive: true, disabled: true });
  const save = userIds => api.request(api.operation('save', { expectedRevision: 1, event: api.edit({ audience: { mode: 'invited', userIds } }) }), 'admin');
  for (const ids of [[], ['not/an/id'], ['missing'], ['inactive'], ['disabled'], Array(101).fill('alice')]) {
    assert.equal((await save(ids)).status, 400);
  }
  await api.join();
  assert.match((await save(['bob'])).body.error, /keep all active participants/i);
  assert.equal((await save(['alice', 'alice'])).status, 200);
  assert.deepEqual(api.records.get('companyEvents/event1').audience.userIds, ['alice']);
  assert.equal(api.entry().status, 'confirmed');
  assert.equal(api.calls.length, 1);
});

test('Origin Trips enforce exclusive registration without converting previous interest', async () => {
  const api = harness();
  const current = api.records.get('companyEvents/event1');
  current.participation = { mode: 'interest', isOpen: true };
  await api.join();
  const save = patch => api.request(api.operation('save', { expectedRevision: 1, event: api.edit(patch) }), 'admin');
  assert.match((await save({ trip: trip() })).body.error, /must use Registration/);
  assert.match((await save({ trip: trip(), participation: { mode: 'registration', approval: 'manual', isOpen: true } })).body.error, /participation history/);
  assert.equal(api.entry().status, 'interested');
});

test('trip visibility changes neither duplicate a departure nor reset a pending registration', async () => {
  const api = harness();
  const save = (revision, patch) => api.request(api.operation('save', { expectedRevision: revision, event: api.edit(patch) }), 'admin');
  assert.equal((await save(1, { trip: trip(), participation: { ...api.edit().participation, approval: 'manual' } })).status, 200);
  assert.equal((await api.join('alice', { expectedRevision: 2 })).body.participantStatus, 'pending');
  assert.equal((await save(2, { trip: trip({ showInEvents: true }) })).status, 200);
  const overview = (await api.request({ action: 'overview' })).body;
  assert.equal(overview.events.length, 1); assert.equal(overview.events[0].trip.showInEvents, true);
  assert.equal(overview.mine[0].event.id, 'event1'); assert.equal(overview.mine[0].entry.status, 'pending');
  assert.equal((await api.join('alice', { expectedRevision: 3 })).body.changed, false);
  assert.equal(api.calls.length, 1); assert.equal(api.records.get('companyEvents/event1').participantCount, 1);
  assert.equal((await save(3, { trip: null })).status, 400);
});

test('retrospectives need explicit publication after the trip ends and never reopen registration', async () => {
  const api = harness();
  const save = (revision, patch) => api.request(api.operation('save', { expectedRevision: revision, event: api.edit(patch) }), 'admin');
  assert.equal((await save(1, { trip: trip({ recapPublished: true, recap: 'A finished story' }) })).status, 400);
  assert.equal((await save(1, { trip: trip({ recap: 'A finished story' }) })).status, 200);
  api.state.now += 86400001;
  const view = async () => (await api.request({ action: 'details', eventId: 'event1' })).body.event;
  assert.equal((await view()).trip.recap, ''); assert.equal((await view()).trip.recapPublished, false);
  assert.equal((await save(2, { trip: trip({ recapPublished: true, recap: 'A finished story' }) })).status, 200);
  assert.equal((await view()).trip.recap, 'A finished story'); assert.equal((await view()).ended, true);
  assert.equal((await api.join('bob', { expectedRevision: 3 })).status, 400);
  assert.equal((await save(3, { status: 'cancelled' })).status, 200);
  assert.equal((await api.request({ action: 'overview' })).body.events.length, 0);
});

test('gallery references are scoped and ordered; the first photo covers the summary without preloading video', async () => {
  const api = harness();
  const invalid = patch => api.request(api.operation('save', { expectedRevision: 1, event: api.edit(patch) }), 'admin');
  assert.equal((await invalid({ gallery: Array(7).fill({ dataUrl: coverData }) })).status, 400);
  assert.equal((await invalid({ videoUrl: 'https://www.youtube.com.evil.test/watch?v=abcdefghijk' })).status, 400);
  const foreign = `EventCovers/foreign/${'a'.repeat(64)}.jpg`;
  assert.equal((await invalid({ gallery: [{ fileKey: foreign, url: `https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/${foreign}` }] })).status, 400);
  assert.equal(api.storageCalls.length, 0);
  const otherPhoto = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0x02, 0xff, 0xd9]).toString('base64')}`;
  const body = api.operation('save', { expectedRevision: 1, event: api.edit({ cover: null, gallery: [{ dataUrl: coverData, alt: 'First' }, { dataUrl: otherPhoto, alt: 'Second' }], videoUrl: 'https://youtu.be/abcdefghijk' }) });
  assert.equal((await api.request(body, 'admin')).status, 200);
  const summary = (await api.request({ action: 'overview' })).body.events[0];
  assert.equal(summary.cover.alt, 'First'); assert.equal(summary.gallery, undefined); assert.equal(summary.videoId, undefined);
  const detail = (await api.request({ action: 'details', eventId: 'event1' })).body.event;
  assert.deepEqual(detail.gallery.map(photo => photo.alt), ['First', 'Second']); assert.equal(detail.videoId, 'abcdefghijk');
  await api.request(body, 'admin'); assert.equal(api.storageCalls.length, 2); assert.equal(api.calls.length, 0);
});
