const { createHash } = require('node:crypto');
const { renderCustomerEmail } = require('./customerEmailTemplate');
const { eventAudienceAllows } = require('./eventAudience');

const STATES = ['interested', 'pending', 'confirmed', 'declined', 'cancelled'];
const ACTIVE = ['interested', 'pending', 'confirmed'];
const validId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const fail = (message, status = 400) => { const error = new Error(message); error.status = status; throw error; };
const text = (value, max = 200) => {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max) fail('Some fields are invalid or too long.');
  return value.trim();
};
const email = value => String(value || '').trim().toLowerCase();
const isAdmin = user => Array.isArray(user?.roles) && user.roles.some(role => role === 'admin' || role === 'developer');
const activeUser = user => user?.isActive === true && user.disabled !== true;
const millis = value => value?.toMillis?.() ?? (typeof value === 'number' ? value : typeof value?.seconds === 'number' ? value.seconds * 1000 : null);
const countsOf = event => Object.fromEntries(STATES.map(state => [state, event.participationCounts?.[state] || 0]));
const revisionOf = event => event.participationRevision || 0;
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COVER_BUCKET = 'caribbeangoods-content-s3';
const coverUrl = key => `https://${COVER_BUCKET}.s3.eu-west-2.amazonaws.com/${key}`;
const MAX_GALLERY_PHOTOS = 6;
const MAX_INVITEES = 100;

function audienceInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Choose an event audience.');
  if (value.mode === 'all') return { mode: 'all' };
  if (value.mode !== 'invited' || !Array.isArray(value.userIds) || value.userIds.length === 0 ||
      value.userIds.length > MAX_INVITEES || !value.userIds.every(validId)) fail('Select between 1 and 100 invited accounts.');
  return { mode: 'invited', userIds: [...new Set(value.userIds)].sort() };
}

function prepareCover(value, eventId) {
  if (value == null) return { cover: value };
  if (typeof value !== 'object' || Array.isArray(value)) fail('Choose a valid event cover.');
  const alt = text(value.alt, 200);
  if (value.dataUrl != null) {
    if (typeof value.dataUrl !== 'string' || value.dataUrl.length > 2800000) fail('Choose a prepared JPG cover smaller than 2 MB.');
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value.dataUrl);
    if (!match) fail('Choose a prepared JPG cover.');
    const buffer = Buffer.from(match[1], 'base64');
    if (buffer.length < 4 || buffer.length > 2 * 1024 * 1024 || buffer.toString('base64') !== match[1] ||
      buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff || buffer.at(-2) !== 0xff || buffer.at(-1) !== 0xd9) fail('Choose a valid JPG cover smaller than 2 MB.');
    const fileKey = `EventCovers/${eventId}/${createHash('sha256').update(buffer).digest('hex')}.jpg`;
    return { cover: { fileKey, url: coverUrl(fileKey), alt }, buffer };
  }
  if (typeof value.fileKey !== 'string' || !new RegExp(`^EventCovers/${eventId}/[a-f0-9]{64}\\.jpg$`).test(value.fileKey) || value.url !== coverUrl(value.fileKey)) fail('This cover does not belong to this event.');
  return { cover: { fileKey: value.fileKey, url: coverUrl(value.fileKey), alt } };
}

function prepareGallery(value, eventId) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_GALLERY_PHOTOS || value.some(photo => !photo)) fail('Choose up to six gallery photos.');
  return [...new Map(value.map(photo => {
    const prepared = prepareCover(photo, eventId);
    return [prepared.cover.fileKey, prepared];
  })).values()];
}

function youtubeId(value) {
  const link = text(value, 500);
  if (!link) return null;
  let id;
  try {
    const url = new URL(link);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) {
      if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
      if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
        id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)$/)?.[1];
      }
    }
  } catch { /* Report all invalid links in the same way. */ }
  if (!/^[A-Za-z0-9_-]{11}$/.test(id || '')) fail('Enter a valid HTTPS YouTube video link.');
  return id;
}

function tripInput(value) {
  if (value == null) return value;
  if (typeof value !== 'object' || Array.isArray(value) || typeof value.showInEvents !== 'boolean' || typeof value.recapPublished !== 'boolean') fail('Choose valid trip visibility settings.');
  return { showInEvents: value.showInEvents, itinerary: text(value.itinerary, 10000), recap: text(value.recap, 10000), recapPublished: value.recapPublished };
}

function londonMidnight(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) fail('Choose a valid event date.');
  const target = Date.parse(`${value}T00:00:00Z`);
  let guess = target;
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  for (let index = 0; index < 3; index++) {
    const parts = Object.fromEntries(formatter.formatToParts(guess).map(part => [part.type, part.value]));
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    guess += target - local;
  }
  return guess;
}

function configOf(value) {
  const config = value || { mode: 'none' };
  if (!['none', 'interest', 'registration'].includes(config.mode)) fail('Choose a participation mode.');
  if (config.mode === 'none') return { mode: 'none', approval: 'automatic', capacity: null, closesAtMs: null, isOpen: false };
  if (typeof config.isOpen !== 'boolean') fail('Choose whether participation is open.');
  const closesAtMs = config.closesAtMs == null ? null : config.closesAtMs;
  if (closesAtMs !== null && (!Number.isSafeInteger(closesAtMs) || closesAtMs < 0)) fail('Choose a valid participation deadline.');
  if (config.mode === 'interest') return { mode: 'interest', approval: 'automatic', capacity: null, closesAtMs, isOpen: config.isOpen };
  if (!['automatic', 'manual'].includes(config.approval)) fail('Choose how registrations are confirmed.');
  if (config.capacity != null && (!Number.isSafeInteger(config.capacity) || config.capacity < 1)) fail('Capacity must be a positive whole number, or left blank.');
  return { mode: 'registration', approval: config.approval, capacity: config.capacity ?? null, closesAtMs, isOpen: config.isOpen };
}

const startOf = event => { try { return event.isAllDay ? londonMidnight(event.startDate) : millis(event.startAt); } catch { return null; } };
function endOf(event, startAtMs) {
  if (event.isAllDay && startAtMs != null) {
    try {
      const nextDay = new Date(Date.parse(`${event.endDate || event.startDate}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
      return londonMidnight(nextDay);
    } catch { return null; }
  }
  return millis(event.endAt) ?? startAtMs;
}
function eventView(id, event, now, details = false) {
  const participation = configOf(event.participation);
  const startAtMs = startOf(event);
  const counts = countsOf(event);
  const endsAt = endOf(event, startAtMs);
  const ended = endsAt == null || now >= endsAt;
  const recapPublished = !!(event.trip?.recapPublished && event.status === 'published' && endsAt != null && ended);
  const remaining = participation.capacity == null ? null : Math.max(0, participation.capacity - counts.confirmed);
  const closedReason = event.status !== 'published' ? (event.status === 'cancelled' ? 'Event cancelled' : 'Not published') :
    participation.mode === 'none' ? 'No participation' : startAtMs == null || now >= startAtMs ? 'Event has started' :
    !participation.isOpen ? 'Participation closed' : participation.closesAtMs != null && now >= participation.closesAtMs ? 'Deadline passed' :
    remaining === 0 ? 'Fully booked' : null;
  return { id, title: event.title || '', description: event.description || '', location: event.location || '', tag: event.tag || '', isPinned: !!event.isPinned,
    cover: event.cover || event.gallery?.[0] || null,
    trip: event.trip ? { showInEvents: event.trip.showInEvents, recapPublished,
      ...(details ? { itinerary: event.trip.itinerary, recap: recapPublished ? event.trip.recap : '' } : {}) } : null,
    ...(details ? { gallery: event.gallery || [], videoId: event.videoId || null } : {}),
    status: event.status, isAllDay: !!event.isAllDay, startDate: event.startDate || null, endDate: event.endDate || null,
    startAtMs, endAtMs: millis(event.endAt), participation, revision: revisionOf(event), remaining, closedReason, past: startAtMs == null || now >= startAtMs,
    ended };
}

function eventInput(raw) {
  if (!raw || !['draft', 'published', 'cancelled'].includes(raw.status) || typeof raw.isAllDay !== 'boolean') fail('Choose a valid event status and date.');
  const title = text(raw.title);
  if (!title) fail('Title is required.');
  const startAtMs = raw.isAllDay ? londonMidnight(raw.startDate) : raw.startAtMs;
  const endAtMs = raw.isAllDay ? null : raw.endAtMs ?? null;
  if (!Number.isSafeInteger(startAtMs) || (endAtMs != null && (!Number.isSafeInteger(endAtMs) || endAtMs < startAtMs))) fail('Choose a valid date range.');
  if (raw.isAllDay && raw.endDate && londonMidnight(raw.endDate) < startAtMs) fail('End date cannot precede start date.');
  const participation = configOf(raw.participation);
  if (participation.closesAtMs != null && participation.closesAtMs > startAtMs) fail('The participation deadline cannot be after the event starts.');
  return { title, description: text(raw.description, 5000) || null, location: text(raw.location, 500) || null, tag: text(raw.tag, 80) || null,
    status: raw.status, isPinned: !!raw.isPinned, isAllDay: raw.isAllDay, startAtMs, endAtMs,
    startDate: raw.isAllDay ? raw.startDate : null, endDate: raw.isAllDay ? raw.endDate || null : null, participation };
}

const operationView = (id, operation) => {
  const counts = { pending: 0, sending: 0, sent: 0, failed: 0, unknown: 0, skipped: 0 };
  for (const recipient of operation.recipients) counts[recipient.state]++;
  return { operationId: id, ...operation.result, kind: operation.kind, createdAtMs: operation.createdAtMs,
    notifications: { ...counts, total: operation.recipients.length, lastClaimAtMs: operation.lastClaimAtMs || null } };
};

function renderNotification(event, recipient, kind) {
  const labels = { interested: 'Interest received', pending: 'Registration request received', confirmed: 'Registration confirmed', declined: 'Registration update', cancelled: 'Participation cancelled' };
  const heading = kind === 'event_cancelled' ? 'Event cancelled' : kind === 'event_updated' ? 'Event details updated' : labels[recipient.status];
  const message = kind === 'event_cancelled' ? 'This event has been cancelled. Any previous confirmation is no longer valid.' :
    kind === 'event_updated' ? 'The date, time or location of this event has changed. Please review the current details below.' :
    recipient.status === 'interested' ? 'We have received your interest. This does not reserve a place.' :
    recipient.status === 'pending' ? 'Your request is awaiting approval. You do not have a confirmed place yet.' :
    recipient.status === 'confirmed' ? 'Your registration is confirmed. One place has been reserved for your account.' :
    recipient.status === 'declined' ? 'Your participation request was not approved. No place is reserved.' : 'Your participation has been cancelled. No place is reserved.';
  const when = event.isAllDay ? `${event.startDate}${event.endDate ? ` to ${event.endDate}` : ''} (all day, Europe/London)` :
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'full', timeStyle: 'short' }).format(millis(event.startAt)) + ' (Europe/London)';
  const paragraphs = [`Hi ${recipient.name},`, message, event.title, when, event.location || '', recipient.reason ? `Team note: ${recipient.reason}` : '',
    'You can review your participation in the Events panel of the portal. If you need help, reply to this email.'].filter(Boolean);
  const html = renderCustomerEmail({ subject: `${heading}: ${event.title}`, customerTemplate: { version: 'customer-v1', heading, kicker: 'Your events' },
    html: paragraphs.map(value => `<p style="margin:0 0 22px;font-size:16px;line-height:1.75;color:#343a37;">${escape(value).replace(/\n/g, '<br>')}</p>`).join('') +
      '<p><a href="https://www.caribbeangoods.co.uk/Portal" style="color:#19462b;">View events in the portal</a></p>' });
  return { subject: `${heading}: ${event.title}`, html, text: paragraphs.join('\n\n') + '\n\nhttps://www.caribbeangoods.co.uk/Portal' };
}

module.exports = function createEventParticipationHandler({ admin, ses, s3, sender, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const getSender = () => {
    if (!sender) { const AWS = require('aws-sdk'); sender = new AWS.SES({ region: ses.config.region, credentials: ses.config.credentials,
      credentialProvider: ses.config.credentialProvider, endpoint: ses.endpoint, maxRetries: 0, httpOptions: { connectTimeout: 3000, timeout: 10000 } }); }
    return sender;
  };
  return async (req, res) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return res.status(401).json({ error: 'Please sign in.' });
    let actor;
    try { actor = await admin.auth().verifyIdToken(token, true); }
    catch { return res.status(401).json({ error: 'Please sign in again.' }); }
    const db = admin.firestore();
    const users = db.collection('users'), events = db.collection('companyEvents'), participants = db.collection('eventParticipants'), operations = db.collection('eventParticipationOperations');
    const actorRef = users.doc(actor.uid);
    const stamp = () => admin.firestore.FieldValue.serverTimestamp();
    const participantRef = (eventId, uid) => participants.doc(createHash('sha256').update(JSON.stringify([eventId, uid])).digest('hex'));
    try {
      const user = (await actorRef.get()).data();
      if (!activeUser(user)) fail('Your account must be active to manage participation.', 403);
      const adminActor = isAdmin(user);
      const body = req.body || {};
      const requireAdmin = () => { if (!adminActor) fail('Administrator access is required.', 403); };
      const checkOperation = operation => { if (operation.actorUid !== actor.uid && !adminActor) fail('This operation belongs to another account.', 403); };
      const actorCheck = async (tx, adminOnly) => {
        const account = (await tx.get(actorRef)).data();
        if (!activeUser(account) || (adminOnly && !isAdmin(account))) fail('Your access changed. Refresh your session.', 403);
        return account;
      };

      if (body.action === 'inviteDirectory') {
        requireAdmin();
        const directory = await users.where('isActive', '==', true).get();
        return res.json({ accounts: directory.docs.filter(doc => activeUser(doc.data())).map(doc => {
          const account = doc.data();
          return { uid: doc.id, name: String(account.name || account.displayName || [account.firstName, account.lastName].filter(Boolean).join(' ') || account.email || 'Portal account'), email: String(account.email || '') };
        }) });
      }
      if (body.action === 'overview') {
        const [published, own] = await Promise.all([events.where('status', '==', 'published').get(), participants.where('uid', '==', actor.uid).get()]);
        const eventMap = new Map(published.docs.map(doc => [doc.id, doc.data()]));
        const mine = [];
        for (const doc of own.docs) {
          const entry = doc.data();
          if (!eventMap.has(entry.eventId)) { const event = await events.doc(entry.eventId).get(); if (event.exists) eventMap.set(event.id, event.data()); }
          const event = eventMap.get(entry.eventId);
          if (eventAudienceAllows(event, actor.uid)) mine.push({ event: eventView(entry.eventId, event, now()), entry: { status: entry.status, revision: entry.revision, notes: entry.notes, reason: entry.reason || '', updatedAtMs: entry.updatedAtMs } });
        }
        return res.json({ version: 1, serverNow: now(), events: published.docs.filter(doc => eventAudienceAllows(doc.data(), actor.uid)).map(doc => eventView(doc.id, doc.data(), now())), mine });
      }
      if (['operationStatus', 'process', 'reviewUnknown'].includes(body.action)) {
        if (!validId(body.operationId)) fail('Invalid operation reference.');
        const operationRef = operations.doc(body.operationId);
        const snapshot = await operationRef.get();
        if (!snapshot.exists) fail('No saved change was found for this reference.', 404);
        checkOperation(snapshot.data());
        if (body.action === 'operationStatus') return res.json(operationView(snapshot.id, snapshot.data()));
        if (body.action === 'reviewUnknown') {
          requireAdmin(); if (body.confirmed !== true) fail('Confirm review of the unconfirmed sends.');
          await db.runTransaction(async tx => {
            await actorCheck(tx, true);
            const current = (await tx.get(operationRef)).data();
            if (current.lastClaimAtMs > now() - 120000) fail('Sending may still be running. Wait two minutes before reviewing it.', 409);
            tx.update(operationRef, { recipients: current.recipients.map(recipient => recipient.state === 'sending' ? { ...recipient, state: 'unknown' } : recipient) });
            tx.set(db.collection('systemLogs').doc(), { action: 'event.participation.reviewUnknown', level: 'warning', status: 'success',
              actorUid: actor.uid, targetType: 'companyEvent', targetId: current.eventId, after: { operationId: snapshot.id }, createdAt: stamp() });
          });
          return res.json(operationView(snapshot.id, (await operationRef.get()).data()));
        }
        return res.json(await process(operationRef));
      }
      if (!validId(body.eventId)) fail('Invalid event reference.');
      const eventRef = events.doc(body.eventId);
      if (body.action === 'details') {
        const [event, entry] = await Promise.all([eventRef.get(), participantRef(body.eventId, actor.uid).get()]);
        if (!eventAudienceAllows(event.data(), actor.uid) || (!adminActor && event.data().status !== 'published' && !entry.exists)) fail('This event is not available.', 404);
        return res.json({ event: eventView(event.id, event.data(), now(), true), entry: entry.exists ? { status: entry.data().status, revision: entry.data().revision, notes: entry.data().notes, reason: entry.data().reason || '' } : null });
      }
      if (body.action === 'participants' || body.action === 'operations') {
        requireAdmin();
        const snapshot = await (body.action === 'participants' ? participants : operations).where('eventId', '==', body.eventId).get();
        const event = await eventRef.get();
        if (!event.exists) fail('This event no longer exists.', 404);
        return res.json(body.action === 'participants' ? { event: eventView(event.id, event.data(), now()),
          counts: countsOf(event.data()), participants: snapshot.docs.map(doc => { const entry = doc.data(); return { uid: entry.uid, name: entry.name, email: entry.email, company: entry.company,
            status: entry.status, notes: entry.notes, reason: entry.reason || '', revision: entry.revision, createdAtMs: entry.createdAtMs, updatedAtMs: entry.updatedAtMs }; }) } :
          { operations: snapshot.docs.map(doc => operationView(doc.id, doc.data())).sort((a, b) => b.createdAtMs - a.createdAtMs) });
      }
      if (!['save', 'delete', 'join', 'withdraw', 'review'].includes(body.action) || !validId(body.operationId) || body.confirmed !== true) fail('Review and confirm the change.');
      const adminOnly = ['save', 'delete', 'review'].includes(body.action);
      if (adminOnly) requireAdmin();
      const normalized = body.action === 'save' ? eventInput(body.event) : null;
      const prepared = body.action === 'save' ? prepareCover(body.event.cover, body.eventId) : null;
      if (prepared?.cover !== undefined) normalized.cover = prepared.cover;
      const gallery = normalized ? prepareGallery(body.event.gallery, body.eventId) : undefined;
      if (gallery) normalized.gallery = gallery.map(item => item.cover);
      if (normalized && body.event.videoUrl !== undefined) normalized.videoId = youtubeId(body.event.videoUrl);
      if (normalized && body.event.trip !== undefined) normalized.trip = tripInput(body.event.trip);
      if (normalized && body.event.audience !== undefined) normalized.audience = audienceInput(body.event.audience);
      const fingerprint = createHash('sha256').update(JSON.stringify({ ...body, event: normalized })).digest('hex');
      const operationRef = operations.doc(body.operationId);
      const uploads = [...new Map([prepared, ...(gallery || [])].filter(item => item?.buffer).map(item => [item.cover.fileKey, item])).values()];
      if (uploads.length) {
        const previous = await operationRef.get();
        if (previous.exists && (previous.data().actorUid !== actor.uid || previous.data().fingerprint !== fingerprint)) fail('This operation reference was already used for another change.', 409);
        if (!previous.exists) {
          const current = await eventRef.get();
          if (body.expectedRevision !== revisionOf(current.data() || {})) fail('This event changed. Reload it before saving.', 409);
          // Immutable, content-addressed keys keep retries safe; never delete old cover versions here.
          if (!s3) fail('Image uploads are not available. Update the Events backend first.', 422);
          try {
            for (const item of uploads) await s3.putObject({ Bucket: COVER_BUCKET, Key: item.cover.fileKey, Body: item.buffer,
              ContentType: 'image/jpeg', CacheControl: 'public, max-age=31536000, immutable' }).promise();
          } catch (error) {
            console.error('Event image upload:', error.code || 'unavailable');
            fail(uploads.length === 1 && uploads[0] === prepared ? 'The cover could not be uploaded. The event was not saved. Try again or remove the cover.' : 'Event photos could not be uploaded. The event was not saved. Try again or remove the new photos.', 422);
          }
        }
      }
      await db.runTransaction(async tx => {
        const account = await actorCheck(tx, adminOnly);
        const [previous, eventSnapshot] = await Promise.all([tx.get(operationRef), tx.get(eventRef)]);
        if (previous.exists) {
          if (previous.data().actorUid !== actor.uid || previous.data().fingerprint !== fingerprint) fail('This operation reference was already used for another change.', 409);
          return;
        }
        const event = eventSnapshot.data();
        if (!event && body.action !== 'save') fail('This event no longer exists.', 404);
        const recipients = [];
        let kind = body.action;
        let changed = true;
        const result = { eventId: body.eventId, action: body.action, changed: true };
        if (body.action === 'save') {
          if (body.expectedRevision !== (event ? revisionOf(event) : 0)) fail('This event changed. Reload it before saving.', 409);
          const counts = countsOf(event || {});
          const activeCount = counts.interested + counts.pending + counts.confirmed;
          const audience = normalized.audience ?? event?.audience;
          const narrowing = normalized.audience?.mode === 'invited' && JSON.stringify(normalized.audience) !== JSON.stringify(event?.audience);
          const keepParticipants = narrowing && activeCount && event?.status !== 'cancelled';
          if (narrowing) {
            const added = audience.userIds.filter(uid => event?.audience?.mode !== 'invited' || !event.audience.userIds?.includes(uid));
            const invitees = await Promise.all(added.map(uid => tx.get(users.doc(uid))));
            if (invitees.some(invitee => !activeUser(invitee.data()))) fail('Only active portal accounts can be invited. Refresh the invitation list.');
          }
          if (event?.participantCount && configOf(event.participation).mode !== normalized.participation.mode) fail('This event has participation history. Close participation instead of changing its mode.');
          const trip = normalized.trip === undefined ? event?.trip : normalized.trip;
          if (trip && normalized.participation.mode !== 'registration') fail('Origin trips must use Registration.');
          if (event?.trip && event.participantCount && !trip) fail('An origin trip with registrations must keep its trip record.');
          if (trip?.recapPublished && normalized.status !== 'cancelled') {
            const end = endOf({ ...normalized, endAt: normalized.endAtMs }, normalized.startAtMs);
            if (end == null || now() < end) fail('A retrospective can only be published once the trip has ended.');
            if (!trip.recap && !(normalized.gallery ?? event?.gallery)?.length && !(normalized.videoId === undefined ? event?.videoId : normalized.videoId)) fail('Add a retrospective, gallery photos or a video before publishing the retrospective.');
          }
          if (normalized.participation.capacity != null && normalized.participation.capacity < counts.confirmed) fail('Capacity cannot be lower than the number of confirmed places.');
          if (event?.status === 'published' && normalized.status === 'draft' && activeCount) fail('An event with participants cannot be hidden as a draft. Close participation or cancel it.');
          if (event?.status === 'cancelled' && normalized.status !== 'cancelled' && event.participantCount) fail('A cancelled event with participation history cannot be reopened. Create a new event instead.');
          const cancelling = event && event.status !== 'cancelled' && normalized.status === 'cancelled';
          const changedDetails = event?.status === 'published' && normalized.status === 'published' &&
            (startOf(event) !== normalized.startAtMs || millis(event.endAt) !== normalized.endAtMs || (event.location || '') !== (normalized.location || '') || event.title !== normalized.title || event.endDate !== normalized.endDate);
          if (cancelling || changedDetails || keepParticipants) {
            const existing = await tx.get(participants.where('eventId', '==', body.eventId));
            for (const doc of existing.docs) {
              const entry = doc.data();
              if (!ACTIVE.includes(entry.status)) continue;
              const allowed = eventAudienceAllows({ audience }, entry.uid);
              if (keepParticipants && !allowed) fail('Keep all active participants invited, or cancel their participation before restricting access.');
              if (allowed && (cancelling || changedDetails)) recipients.push({ ...recipientOf(entry), state: 'pending' });
            }
            if (cancelling || changedDetails) kind = cancelling ? 'event_cancelled' : 'event_updated';
          }
          const { startAtMs, endAtMs, ...fields } = normalized;
          const value = { ...fields, status: event ? normalized.status : 'draft', startAt: admin.firestore.Timestamp.fromMillis(startAtMs),
            endAt: endAtMs == null ? null : admin.firestore.Timestamp.fromMillis(endAtMs), participationCounts: counts,
            participantCount: event?.participantCount || 0, participationRevision: revisionOf(event || {}) + 1, updatedAt: stamp() };
          if (event) tx.update(eventRef, value); else tx.set(eventRef, { ...value, createdAt: stamp() });
        } else if (body.action === 'delete') {
          const history = await tx.get(participants.where('eventId', '==', body.eventId).limit(1));
          if (!history.empty) fail('This event has participation history. Cancel it instead of deleting it.');
          if (body.expectedRevision !== revisionOf(event)) fail('This event changed. Reload before deleting.', 409);
          tx.delete(eventRef);
        } else {
          const targetUid = body.action === 'review' ? body.uid : actor.uid;
          if (!validId(targetUid)) fail('Choose a valid participant.');
          if (body.action !== 'review' && !eventAudienceAllows(event, targetUid)) fail('This event is not available.', 404);
          const entryRef = participantRef(body.eventId, targetUid);
          const entrySnapshot = await tx.get(entryRef);
          const old = entrySnapshot.data();
          const view = eventView(body.eventId, event, now());
          const counts = countsOf(event);
          let nextStatus;
          let reason = '';
          if (body.action === 'join') {
            if (body.expectedRevision !== view.revision) fail('Event details changed. Review them before participating.', 409);
            if (old && ACTIVE.includes(old.status)) changed = false;
            else {
              if (view.closedReason) fail(view.closedReason + '.');
              if (old?.status === 'declined') fail('Your request was not approved. Please contact the team.');
              if (old?.updatedAtMs > now() - 30000) fail('Please wait a short moment before requesting again.');
            }
            nextStatus = view.participation.mode === 'interest' ? 'interested' : view.participation.approval === 'manual' ? 'pending' : 'confirmed';
          } else {
            if (!old) fail('No participation record was found.', 404);
            if (body.expectedEntryRevision !== old.revision) fail('This participation changed. Refresh before continuing.', 409);
            if (body.action === 'withdraw') {
              if (event.status === 'cancelled' || old.status === 'cancelled') changed = false;
              else if (!ACTIVE.includes(old.status) || view.past) fail('Please contact the team about this participation.');
              nextStatus = 'cancelled';
            } else {
              nextStatus = body.decision;
              reason = text(body.reason, 1000);
              if (!['confirmed', 'declined', 'cancelled'].includes(nextStatus)) fail('Choose a valid decision.');
              if (old.status === nextStatus) changed = false;
              else if (nextStatus === 'confirmed') {
                if (!eventAudienceAllows(event, targetUid)) fail('This participant is no longer invited.');
                if (old.status !== 'pending' || event.status !== 'published' || view.past || view.participation.mode !== 'registration') fail('Only pending registrations for upcoming published events can be approved.');
                if (view.remaining === 0) fail('There are no places available.');
                if (!activeUser((await tx.get(users.doc(targetUid))).data())) fail('This customer account is no longer active.');
              } else if (nextStatus === 'declined' ? !['pending', 'interested'].includes(old.status) : old.status !== 'confirmed') fail('This decision does not apply to the current status.');
              if (event.status === 'cancelled') fail('This event has been cancelled.');
            }
          }
          if (changed) {
            if (old) counts[old.status] = Math.max(0, counts[old.status] - 1);
            counts[nextStatus]++;
            const profile = body.action === 'join' ? account : old;
            const entry = { eventId: body.eventId, uid: targetUid, name: String(profile.name || profile.displayName || [profile.firstName, profile.lastName].filter(Boolean).join(' ') || profile.email),
              email: email(body.action === 'join' ? actor.email || account.email : old.email), company: String(profile.company || profile.companyName || ''),
              status: nextStatus, mode: view.participation.mode, notes: body.action === 'join' ? text(body.notes, 1000) : old.notes,
              reason, revision: (old?.revision || 0) + 1, createdAtMs: old?.createdAtMs || now(), updatedAtMs: now(), updatedBy: actor.uid };
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email)) fail('Your account needs a valid email address.');
            tx.set(entryRef, entry);
            tx.update(eventRef, { participationCounts: counts, participantCount: (event.participantCount || 0) + (old ? 0 : 1) });
            recipients.push({ ...recipientOf(entry), reason, state: 'pending' });
          }
          result.participantStatus = changed ? nextStatus : old.status;
        }
        result.changed = changed;
        const operation = { actorUid: actor.uid, eventId: body.eventId, fingerprint, kind, result, recipients, createdAtMs: now(), lastClaimAtMs: null };
        if (Buffer.byteLength(JSON.stringify(operation)) > 700000) fail('Too many notification recipients for one update. Contact support before changing this event.');
        tx.set(operationRef, operation);
        if (changed) tx.set(db.collection('systemLogs').doc(), { action: `event.participation.${body.action}`, level: 'info', status: 'success',
          actorUid: actor.uid, actorEmail: actor.email || user.email || '', targetType: 'companyEvent', targetId: body.eventId,
          after: { kind, uid: body.action === 'review' ? body.uid : actor.uid }, createdAt: stamp() });
      });
      return res.json(await process(operationRef));

      function recipientOf(entry) { return { uid: entry.uid, name: entry.name, email: entry.email, status: entry.status, revision: entry.revision, reason: entry.reason || '' }; }
      async function process(operationRef) {
        const batch = await db.runTransaction(async tx => {
          const currentActor = await actorCheck(tx, false);
          const snapshot = await tx.get(operationRef);
          const operation = snapshot.data();
          checkOperation(operation);
          if (operation.actorUid !== actor.uid && !isAdmin(currentActor)) fail('Administrator access changed.', 403);
          if (operation.recipients.some(recipient => recipient.state === 'sending')) return [];
          const selected = operation.recipients.map((recipient, index) => ({ ...recipient, index })).filter(recipient => recipient.state === 'pending').slice(0, 5);
          if (selected.length) tx.update(operationRef, { lastClaimAtMs: now(), recipients: operation.recipients.map((recipient, index) =>
            selected.some(item => item.index === index) ? { ...recipient, state: 'sending' } : recipient) });
          return selected;
        });
        for (const [index, recipient] of batch.entries()) {
          if (index) await wait(1000);
          let state = 'sent';
          try {
            const operation = (await operationRef.get()).data();
            const [event, participant, customer] = await Promise.all([events.doc(operation.eventId).get(), participantRef(operation.eventId, recipient.uid).get(), users.doc(recipient.uid).get()]);
            if (!eventAudienceAllows(event.data(), recipient.uid) || !participant.exists || !activeUser(customer.data()) || email(customer.data().email) !== recipient.email ||
              (['event_cancelled', 'event_updated'].includes(operation.kind) && !ACTIVE.includes(participant.data().status)) || (!['event_cancelled', 'event_updated'].includes(operation.kind) &&
              (participant.data().revision !== recipient.revision || event.data().status === 'cancelled'))) state = 'skipped';
            else if (operation.kind === 'event_updated' && event.data().status !== 'published') state = 'skipped';
            else {
              const mail = renderNotification(event.data(), recipient, operation.kind);
              await getSender().sendEmail({ Source: 'info@caribbeangoods.co.uk', Destination: { ToAddresses: [recipient.email] }, Message: {
                Subject: { Data: mail.subject, Charset: 'UTF-8' }, Body: { Html: { Data: mail.html, Charset: 'UTF-8' }, Text: { Data: mail.text, Charset: 'UTF-8' } } } }).promise();
            }
          } catch (error) { state = error.statusCode >= 400 && error.statusCode < 500 || ['MessageRejected', 'Throttling', 'AccessDenied', 'CredentialsError'].includes(error.code) ? 'failed' : 'unknown'; }
          // A lost commit cannot cause a retry: the persisted sending claim is never auto-reused.
          await db.runTransaction(async tx => {
            const current = (await tx.get(operationRef)).data();
            if (current.recipients[recipient.index].state === 'sending') tx.update(operationRef, { recipients: current.recipients.map((item, index) => index === recipient.index ? { ...item, state } : item) });
          });
        }
        return operationView(operationRef.id, (await operationRef.get()).data());
      }
    } catch (error) {
      console.error('Event participation:', error.status || error.code || 'unconfirmed');
      return res.status(error.status || 500).json({ error: error.status ? error.message : 'The result could not be confirmed. Check the saved operation before trying again.' });
    }
  };
};

module.exports.configOf = configOf;
module.exports.eventView = eventView;
module.exports.londonMidnight = londonMidnight;
