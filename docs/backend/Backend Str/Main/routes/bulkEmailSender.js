const { createHash, randomUUID } = require('node:crypto');
const createBroadcastManager = require('./broadcastManager');
const { eventAudienceAllows } = require('./eventAudience');

const JOBS = 'bulkEmailJobs';
const LEASE_MS = 45000;
const BATCH_MS = 8000;
const MAX_BATCH = 5;
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const eligible = user => user?.isActive === true && user.emailVerified === true && user.disabled !== true;
const normalizeEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function summarize(id, job, busy = false) {
  const counts = { pending: 0, sending: 0, sent: 0, failed: 0, unknown: 0, skipped: 0 };
  const issues = [];
  for (const recipient of Object.values(job.recipients)) {
    counts[recipient.state]++;
    if (['failed', 'unknown'].includes(recipient.state)) {
      issues.push({ email: recipient.email, state: recipient.state, error: recipient.error, attempts: recipient.attempts });
    }
  }
  const status = counts.sending ? 'processing' : counts.pending ? 'pending' : counts.unknown ? 'needs_review' :
    counts.failed ? 'partial' : counts.sent ? 'completed' : 'empty';
  return { version: 2, id, subject: job.subject, purpose: job.purpose, eventId: job.eventId,
    isTest: job.isTest === true, draftId: job.draftId || null, draftRevision: job.draftRevision || null,
    templateVersion: job.templateVersion || null, audienceLabel: job.audienceLabel || 'All eligible users',
    createdBy: job.createdBy, createdAt: job.createdAt, updatedAt: job.updatedAt,
    totalUsers: job.totalUsers, eligibleEmails: Object.keys(job.recipients).length,
    ...counts, status, busy, issues };
}

// An explicit rejection is safe to retry. Timeouts and server/network failures are not.
function definitelyRejected(error) {
  return ['Throttling', 'ThrottlingException', 'TooManyRequestsException', 'LimitExceededException',
    'MessageRejected', 'MailFromDomainNotVerifiedException', 'AccountSendingPausedException',
    'ConfigurationSetDoesNotExistException', 'ConfigurationSetSendingPausedException',
    'AccessDenied', 'AccessDeniedException', 'InvalidParameterValue', 'CredentialsError'].includes(error.code) ||
    (error.statusCode >= 400 && error.statusCode < 500);
}

module.exports = function createBulkEmailHandler({ admin, ses, sender, now = Date.now, wait = sleep }) {
  const broadcasts = createBroadcastManager({ eligible, normalizeEmail, validId, summarize, now });
  // Disable SDK send retries: a lost response must not silently submit the same email twice.
  const getSender = () => {
    if (!sender) {
      const AWS = require('aws-sdk');
      sender = new AWS.SES({ region: ses.config.region, credentials: ses.config.credentials,
        credentialProvider: ses.config.credentialProvider, endpoint: ses.endpoint, maxRetries: 0,
        httpOptions: { connectTimeout: 3000, timeout: 8000 } });
    }
    return sender;
  };

  return async (req, res) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return res.status(401).json({ error: 'Please sign in.' });
    const db = admin.firestore();
    let actor;
    try {
      actor = await admin.auth().verifyIdToken(token, true);
      const snapshot = await db.collection('users').doc(actor.uid).get();
      const user = snapshot.data();
      if (!snapshot.exists || user.isActive !== true || user.disabled === true || !Array.isArray(user.roles) || !user.roles.includes('admin')) {
        return res.status(403).json({ error: 'Only active administrators can send bulk email.' });
      }
    } catch (error) {
      return res.status(401).json({ error: 'Could not verify your session. Please sign in again.' });
    }

    const { action, jobId, subject, html, purpose = 'general', eventId = null } = req.body || {};
    if (action === 'info') return res.json({ version: 2, capabilities: ['broadcasts-v1', 'broadcasts-direct-v1'] });
    const jobs = db.collection(JOBS);
    const control = db.collection('bulkEmailControl').doc('sender');
    let ownedLease;
    try {
      if (broadcasts.supports(action)) return await broadcasts.handle({ body: req.body, db, admin, actor }, res);
      if (action === 'list') {
        let query = jobs.orderBy('createdAt', 'desc');
        if (req.body.before) {
          if (!validId(req.body.before)) return res.status(400).json({ error: 'Invalid history cursor.' });
          const cursor = await jobs.doc(req.body.before).get();
          if (!cursor.exists) return res.status(400).json({ error: 'Refresh email history before loading older sends.' });
          query = query.startAfter(cursor);
        }
        const snapshot = await query.limit(10).get();
        return res.json({ version: 2, jobs: snapshot.docs.map(doc => summarize(doc.id, doc.data())),
          nextCursor: snapshot.docs.length === 10 ? snapshot.docs[snapshot.docs.length - 1].id : null });
      }
      if (!['start', 'status', 'process', 'retry'].includes(action) || !validId(jobId)) {
        return res.status(400).json({ error: 'A valid action and jobId are required.' });
      }
      const ref = jobs.doc(jobId);
      if (action === 'start') {
        if (typeof subject !== 'string' || !subject.trim() || subject.length > 200 || /[\r\n]/.test(subject) ||
          typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > 250000 ||
          !['general', 'event_publish', 'event_reminder'].includes(purpose) ||
          (purpose === 'general' && eventId !== null) ||
          (purpose !== 'general' && !validId(eventId)) ||
          (purpose === 'event_publish' && jobId !== `publish_${eventId}`)) {
          return res.status(400).json({ error: 'A valid subject, HTML message and event reference are required.' });
        }
        let snapshot = await ref.get();
        if (!snapshot.exists) {
          const event = eventId ? (await db.collection('companyEvents').doc(eventId).get()).data() : null;
          if (eventId && (!event || event.status === 'cancelled')) {
            return res.status(409).json({ error: 'This event was deleted or cancelled. No emails were queued.', jobId });
          }
          const users = await db.collection('users').get();
          const recipients = {};
          let totalUsers = 0;
          users.forEach(doc => {
            if (eventId && !eventAudienceAllows(event, doc.id)) return;
            totalUsers++;
            const user = doc.data();
            const email = normalizeEmail(user.email);
            if (!eligible(user) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
            const key = createHash('sha256').update(email).digest('hex');
            recipients[key] = { email, userId: doc.id, state: 'pending', attempts: 0 };
          });
          const job = { subject: subject.trim(), html, purpose, eventId, recipients,
            totalUsers, createdBy: actor.uid, createdAt: now(), updatedAt: now(),
            ...(event?.audience?.mode === 'invited' ? { audienceLabel: 'Invited portal accounts' } : {}) };
          // Leave headroom under Firestore's document size limit for results and errors.
          if (Buffer.byteLength(JSON.stringify(job)) > 400000 || Object.keys(recipients).length > 500) {
            return res.status(400).json({ error: 'This audience or message is too large for this sender. Use a queue-backed sender.' });
          }
          await db.runTransaction(async tx => {
            const existing = await tx.get(ref);
            if (!existing.exists) tx.set(ref, job);
          });
          snapshot = await ref.get();
        }
        const job = snapshot.data();
        if (job.subject !== subject.trim() || job.html !== html || job.purpose !== purpose || job.eventId !== eventId) {
          return res.status(409).json({ error: 'This send already has a saved message. Resume it from email history instead of changing its content.' });
        }
        return res.json(summarize(jobId, job));
      }

      const snapshot = await ref.get();
      if (!snapshot.exists) return res.status(404).json({ error: 'Email send not found.' });
      if (snapshot.data().isTest && snapshot.data().createdBy !== actor.uid) {
        return res.status(403).json({ error: 'Only the initiating administrator can run this test send.' });
      }
      if (action === 'status') return res.json(summarize(jobId, snapshot.data()));
      const initial = summarize(jobId, snapshot.data());
      if (!initial.pending && !initial.sending && (action !== 'retry' || !initial.failed)) return res.json(initial);
      if (initial.eventId) {
        const event = await db.collection('companyEvents').doc(initial.eventId).get();
        if (!event.exists || event.data().status === 'cancelled') {
          return res.status(409).json({ error: 'This event was deleted or cancelled. Its remaining emails will not be sent.', jobId });
        }
      }

      ownedLease = randomUUID();
      const acquired = await db.runTransaction(async tx => {
        const lock = await tx.get(control);
        const saved = await tx.get(ref);
        if ((lock.data()?.leaseUntil || 0) > now()) return false;
        const job = saved.data();
        const recipients = { ...job.recipients };
        for (const [key, recipient] of Object.entries(recipients)) {
          if (recipient.state === 'sending') {
            recipients[key] = { ...recipient, state: 'unknown', error: 'The previous attempt was interrupted. Check SES before taking further action.' };
          } else if (action === 'retry' && recipient.state === 'failed') {
            recipients[key] = { ...recipient, state: 'pending', error: null };
          }
        }
        tx.update(ref, { recipients, updatedAt: now() });
        tx.set(control, { leaseOwner: ownedLease, leaseUntil: now() + LEASE_MS, jobId }, { merge: true });
        return true;
      });
      if (!acquired) return res.status(202).json(summarize(jobId, (await ref.get()).data(), true));

      let quota;
      try { quota = await getSender().getSendQuota().promise(); }
      catch (error) { console.warn('Bulk email quota unavailable; using the conservative sending rate.'); }
      if (quota && ((quota.Max24HourSend >= 0 && quota.SentLast24Hours >= quota.Max24HourSend) || quota.MaxSendRate === 0)) {
        return res.status(429).json({ error: 'The SES daily sending quota has been reached. Resume this send later.', jobId });
      }
      // One bulk recipient per second at most; leave capacity for transactional emails.
      const rate = quota?.MaxSendRate > 0 ? Math.min(1, quota.MaxSendRate / 2) : 1;
      const interval = Math.ceil(1000 / rate);
      const deadline = now() + BATCH_MS;
      let processed = 0;
      let remaining = quota?.Max24HourSend >= 0 ? Math.max(0, Math.floor(quota.Max24HourSend - quota.SentLast24Hours)) : Infinity;
      while (processed < MAX_BATCH && now() < deadline && remaining > 0) {
        const job = (await ref.get()).data();
        const entry = Object.entries(job.recipients).find(([, recipient]) => recipient.state === 'pending');
        if (!entry) break;
        const [key, recipient] = entry;
        const user = (await db.collection('users').doc(recipient.userId).get()).data();
        let skip = !eligible(user) || normalizeEmail(user.email) !== recipient.email;
        if (job.isTest) {
          const account = await admin.auth().getUser(recipient.userId);
          skip = recipient.userId !== job.createdBy || user?.isActive !== true || user.disabled === true ||
            !Array.isArray(user.roles) || !user.roles.includes('admin') || account.disabled ||
            !account.emailVerified || normalizeEmail(account.email) !== recipient.email;
        }
        const lock = (await control.get()).data();
        const delay = Math.max(0, (lock?.nextSendAt || 0) - now());
        if (!skip && now() + delay >= deadline) break;
        if (!skip && delay) await wait(delay);

        const attemptId = randomUUID();
        const claimed = await db.runTransaction(async tx => {
          const lock = await tx.get(control);
          const saved = await tx.get(ref);
          if (lock.data()?.leaseOwner !== ownedLease || lock.data().leaseUntil <= now() || saved.data().recipients[key].state !== 'pending') return false;
          let skipRecipient = skip;
          if (!skipRecipient && job.eventId) {
            const currentEvent = (await tx.get(db.collection('companyEvents').doc(job.eventId))).data();
            skipRecipient = currentEvent?.status === 'cancelled' || !eventAudienceAllows(currentEvent, recipient.userId);
          }
          tx.update(ref, { [`recipients.${key}`]: { ...recipient, state: skipRecipient ? 'skipped' : 'sending',
            attemptId, attempts: recipient.attempts + (skipRecipient ? 0 : 1), attemptedAt: now(), error: null }, updatedAt: now() });
          tx.set(control, { leaseUntil: now() + LEASE_MS, ...(!skipRecipient ? { nextSendAt: now() + interval } : {}) }, { merge: true });
          return { skip: skipRecipient };
        });
        if (!claimed) break;
        processed++;
        if (claimed.skip) continue;
        remaining--;

        let result;
        try {
          const response = await getSender().sendEmail({
            Source: 'info@caribbeangoods.co.uk', Destination: { ToAddresses: [recipient.email] },
            Message: { Subject: { Data: job.subject, Charset: 'UTF-8' }, Body: {
              Html: { Data: job.html, Charset: 'UTF-8' },
              ...(job.text ? { Text: { Data: job.text, Charset: 'UTF-8' } } : {}),
            } },
          }).promise();
          result = response.MessageId ? { state: 'sent', messageId: response.MessageId, error: null } :
            { state: 'unknown', error: 'SES returned no confirmation identifier.' };
        } catch (error) {
          result = { state: definitelyRejected(error) ? 'failed' : 'unknown',
            error: String(error.message || 'Email request failed').slice(0, 200), code: String(error.code || 'Unknown').slice(0, 80) };
        }
        // Never put SES inside a Firestore transaction: transaction callbacks can run again.
        await db.runTransaction(async tx => {
          const saved = await tx.get(ref);
          const lock = await tx.get(control);
          const current = saved.data().recipients[key];
          if (current.attemptId === attemptId && ['sending', 'unknown'].includes(current.state)) {
            tx.update(ref, { [`recipients.${key}`]: { ...current, ...result }, updatedAt: now() });
          }
          if (lock.data()?.leaseOwner === ownedLease) {
            tx.set(control, { nextSendAt: Math.max(lock.data().nextSendAt || 0, now() + interval) }, { merge: true });
          }
        });
      }
      return res.json(summarize(jobId, (await ref.get()).data()));
    } catch (error) {
      console.error('Bulk email operation failed:', error);
      return res.status(500).json({ error: 'The send could not be confirmed. Resume the saved send from email history; do not create a duplicate.', jobId });
    } finally {
      if (ownedLease) {
        try {
          await db.runTransaction(async tx => {
            const lock = await tx.get(control);
            if (lock.data()?.leaseOwner === ownedLease) tx.set(control, { leaseUntil: 0 }, { merge: true });
          });
        } catch (error) { console.error('Could not release bulk email lease:', error); }
      }
    }
  };
};
