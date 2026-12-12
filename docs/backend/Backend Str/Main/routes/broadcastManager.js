const { createHash } = require('node:crypto');
const { normalizeContent, renderBroadcastEmail } = require('./broadcastEmailTemplate');
const ACTIONS = new Set(['broadcastData', 'broadcastDraft', 'saveBroadcastDraft', 'archiveBroadcastDraft',
  'saveBroadcastGroup', 'deleteBroadcastGroup', 'previewBroadcast', 'sendTestBroadcast', 'startBroadcast', 'sendBroadcast']);
const error = (message, status = 400) => { const result = new Error(message); result.status = status; throw result; };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

module.exports = function createBroadcastManager({ eligible, normalizeEmail, validId, summarize, now }) {
  const ids = (values, max = 500) => {
    if (!Array.isArray(values) || values.length > max || values.some(id => !validId(id))) error('Invalid recipient selection.');
    return [...new Set(values)].sort();
  };
  const audience = input => {
    if (!input || !['all', 'selected'].includes(input.mode)) error('Choose an audience.');
    return input.mode === 'all' ? { mode: 'all', groupIds: [], userIds: [] } :
      { mode: 'selected', groupIds: ids(input.groupIds, 20), userIds: ids(input.userIds) };
  };
  const draftInput = input => ({ ...normalizeContent(input), audience: audience(input?.audience) });
  const summary = (id, draft) => ({ id, subject: draft.subject, template: draft.template, revision: draft.revision,
    sendJobId: draft.sendJobId || null, updatedAt: draft.updatedAt, archived: draft.archived === true });
  const readDraft = async (db, id) => {
    if (!validId(id)) error('Choose a saved draft.');
    const snapshot = await db.collection('broadcastDrafts').doc(id).get();
    if (!snapshot.exists || snapshot.data().archived) error('Draft not found.', 404);
    return { id: snapshot.id, ...snapshot.data() };
  };
  async function resolveAudience(db, selection) {
    const selected = new Set(selection.userIds);
    const names = [];
    for (const id of selection.groupIds) {
      const group = await db.collection('broadcastGroups').doc(id).get();
      if (!group.exists || group.data().archived) error('A selected recipient group was removed. Update the audience.');
      names.push(group.data().name);
      group.data().userIds.forEach(id => selected.add(id));
    }
    const snapshot = await db.collection('users').get();
    const users = snapshot.docs.slice().sort((a, b) => a.id.localeCompare(b.id));
    const recipients = {};
    for (const doc of users) {
      if (selection.mode !== 'all' && !selected.has(doc.id)) continue;
      const user = doc.data();
      const email = normalizeEmail(user.email);
      if (!eligible(user) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
      const key = hash(email);
      if (!recipients[key]) recipients[key] = { email, userId: doc.id, state: 'pending', attempts: 0 };
    }
    const count = Object.keys(recipients).length;
    const totalSelected = selection.mode === 'all' ? snapshot.size : selected.size;
    const label = selection.mode === 'all' ? 'All eligible users' :
      [...names, ...(selection.userIds.length ? [`${selection.userIds.length} selected accounts`] : [])].join(', ') || 'No recipients';
    return { recipients, totalUsers: snapshot.size, count, totalSelected, excluded: totalSelected - count, label };
  }
  const fingerprint = (content, selection, resolved, rendered) => hash({ content, audience: selection,
    templateVersion: rendered.templateVersion, renderedHtml: hash(rendered.html), renderedText: hash(rendered.text),
    recipients: Object.values(resolved.recipients).map(recipient => [recipient.userId, recipient.email]) });
  const jobSize = job => {
    if (Object.keys(job.recipients).length > 500 || Buffer.byteLength(JSON.stringify(job)) > 400000) {
      error('This sender supports up to 500 recipients and a saved message below 400 KB.');
    }
  };

  return { supports: action => ACTIONS.has(action), handle: async ({ body, db, admin, actor }, res) => {
    const { action, draftId, revision } = body;
    const drafts = db.collection('broadcastDrafts');
    const groups = db.collection('broadcastGroups');
    const jobs = db.collection('bulkEmailJobs');
    try {
      if (action === 'broadcastData') {
        const [draftsSnap, groupsSnap, usersSnap] = await Promise.all([
          drafts.orderBy('updatedAt', 'desc').limit(50).get(), groups.get(), db.collection('users').get(),
        ]);
        return res.json({ version: 2,
          drafts: draftsSnap.docs.filter(doc => !doc.data().archived).map(doc => summary(doc.id, doc.data())),
          groups: groupsSnap.docs.filter(doc => !doc.data().archived).map(doc => ({ id: doc.id, ...doc.data() })).sort((a, b) => a.name.localeCompare(b.name)),
          users: usersSnap.docs.map(doc => { const user = doc.data(); return { id: doc.id,
            name: String(user.displayName || [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || 'Account').slice(0, 120),
            email: normalizeEmail(user.email), eligible: eligible(user) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(user.email)) }; }),
        });
      }
      if (action === 'broadcastDraft') return res.json({ version: 2, draft: await readDraft(db, draftId) });
      if (action === 'saveBroadcastDraft') {
        if (!validId(draftId) || !Number.isInteger(revision) || revision < 0) error('Invalid draft version.');
        const content = draftInput(body.draft);
        const ref = drafts.doc(draftId);
        await db.runTransaction(async tx => {
          const saved = await tx.get(ref);
          const previous = saved.data();
          if (saved.exists && (previous.archived || previous.sendJobId)) error('This draft is archived or already sent. Duplicate it to create another message.', 409);
          if ((previous?.revision || 0) !== revision) error('This draft changed elsewhere. Reopen it before saving.', 409);
          tx.set(ref, { ...content, revision: revision + 1, archived: false,
            createdBy: previous?.createdBy || actor.uid, createdAt: previous?.createdAt ?? now(), updatedAt: now() });
        });
        return res.json({ version: 2, draft: await readDraft(db, draftId) });
      }
      if (action === 'archiveBroadcastDraft') {
        await readDraft(db, draftId);
        await drafts.doc(draftId).update({ archived: true, updatedAt: now() });
        return res.json({ version: 2 });
      }
      if (action === 'saveBroadcastGroup') {
        const group = body.group;
        if (!group || !validId(group.id) || typeof group.name !== 'string' || !group.name.trim() || group.name.length > 80 ||
          typeof group.description !== 'string' || group.description.length > 280 || !Number.isInteger(group.revision)) error('Add a group name and valid version.');
        const members = ids(group.userIds);
        const ref = groups.doc(group.id);
        await db.runTransaction(async tx => {
          const saved = await tx.get(ref);
          const previous = saved.data();
          if (previous?.archived || (previous?.revision || 0) !== group.revision) error('This group changed elsewhere. Reopen it before saving.', 409);
          tx.set(ref, { name: group.name.trim(), description: group.description.trim(), userIds: members,
            revision: group.revision + 1, archived: false, updatedAt: now(), createdBy: previous?.createdBy || actor.uid });
        });
        return res.json({ version: 2 });
      }
      if (action === 'deleteBroadcastGroup') {
        if (!validId(body.groupId)) error('Choose a recipient group.');
        await groups.doc(body.groupId).update({ archived: true, updatedAt: now() });
        return res.json({ version: 2 });
      }
      if (action === 'previewBroadcast') {
        if (validId(body.draft?.id)) {
          const saved = await drafts.doc(body.draft.id).get();
          if (saved.data()?.sendJobId) {
            const jobSnapshot = await jobs.doc(saved.data().sendJobId).get();
            if (!jobSnapshot.exists) error('The saved send is missing. Review its history before taking further action.', 409);
            const job = jobSnapshot.data();
            const recipients = Object.values(job.recipients);
            return res.json({ version: 2, html: job.html, text: job.text, templateVersion: job.templateVersion,
              audience: { fingerprint: job.audienceFingerprint || '', count: recipients.length,
                excluded: job.excludedCount || 0, totalSelected: job.totalSelected || recipients.length,
                label: job.audienceLabel, sample: recipients.slice(0, 6).map(recipient => recipient.email) } });
          }
        }
        const content = normalizeContent(body.draft, true);
        const selection = audience(body.draft.audience);
        const resolved = await resolveAudience(db, selection);
        const rendered = renderBroadcastEmail(content);
        return res.json({ version: 2, html: rendered.html, text: rendered.text, templateVersion: rendered.templateVersion,
          audience: { fingerprint: fingerprint(content, selection, resolved, rendered), count: resolved.count,
            excluded: resolved.excluded, totalSelected: resolved.totalSelected, label: resolved.label,
            sample: Object.values(resolved.recipients).slice(0, 6).map(recipient => recipient.email) } });
      }

      if (action === 'sendBroadcast') {
        if (body.confirmed !== true) error('Confirm the message and recipient count before sending.');
        if (!validId(draftId) || !Number.isInteger(revision) || revision < 0) error('Invalid message version.');
        const content = normalizeContent(body.draft, true);
        const selection = audience(body.draft?.audience);
        const rendered = renderBroadcastEmail(content);
        const requestKey = hash({ content, selection, revision, actor: actor.uid });
        const jobId = `broadcast_${draftId}`;
        const jobRef = jobs.doc(jobId);
        const sameRequest = previous => {
          if (previous.requestKey !== requestKey || previous.createdBy !== actor.uid) {
            error('This message already has a different saved send. Open its history or create a new message.', 409);
          }
        };
        // Stable message IDs let a lost response be recovered without another send.
        const existing = await jobRef.get();
        if (existing.exists) { sameRequest(existing.data()); return res.json(summarize(jobId, existing.data())); }
        const resolved = await resolveAudience(db, selection);
        if (!resolved.count) error('There are no eligible recipients in this audience.');
        if (body.audienceFingerprint !== fingerprint(content, selection, resolved, rendered)) {
          error('The message or audience changed. Review the updated preview and confirm again.', 409);
        }
        const job = { subject: content.subject, html: rendered.html, text: rendered.text,
          purpose: 'general', eventId: null, isTest: false, draftId, draftRevision: revision + 1,
          templateVersion: rendered.templateVersion, requestKey, audienceLabel: resolved.label,
          recipients: resolved.recipients, totalUsers: resolved.totalUsers,
          audienceFingerprint: body.audienceFingerprint, excludedCount: resolved.excluded,
          totalSelected: resolved.totalSelected, createdBy: actor.uid, createdAt: now(), updatedAt: now() };
        jobSize(job);
        await db.runTransaction(async tx => {
          const saved = await tx.get(drafts.doc(draftId));
          const savedJob = await tx.get(jobRef);
          if (savedJob.exists) { sameRequest(savedJob.data()); return; }
          const previous = saved.data();
          if (previous?.archived || previous?.sendJobId) error('This message is archived or already sent. Review its history.', 409);
          if ((previous?.revision || 0) !== revision) error('The saved message changed elsewhere. Reopen it before sending.', 409);
          tx.set(drafts.doc(draftId), { ...content, audience: selection, revision: revision + 1,
            archived: false, sendJobId: jobId, createdBy: previous?.createdBy || actor.uid,
            createdAt: previous?.createdAt ?? now(), updatedAt: now() });
          tx.set(jobRef, job);
        });
        return res.json(summarize(jobId, (await jobRef.get()).data()));
      }

      const draft = await readDraft(db, draftId);
      if (draft.revision !== revision) error('The draft changed. Reopen it and preview the current version.', 409);
      const content = normalizeContent(draft, true);
      const rendered = renderBroadcastEmail(content);
      const isTest = action === 'sendTestBroadcast';
      if (!isTest && action !== 'startBroadcast') error('Unknown broadcast action.');
      if (isTest && (!validId(body.testId) || body.testId.length > 100)) error('A unique test request ID is required.');
      const jobId = isTest ? `test_${body.testId}` : `broadcast_${draftId}`;
      const existing = await jobs.doc(jobId).get();
      if (!isTest && draft.sendJobId && !existing.exists) error('The original saved send is missing. It will not be recreated automatically.', 409);
      if (existing.exists) {
        const previous = existing.data();
        if (previous.draftId !== draftId || previous.draftRevision !== revision || previous.isTest !== isTest ||
          (isTest && previous.createdBy !== actor.uid)) error('This request ID belongs to a different saved send.', 409);
        return res.json(summarize(jobId, previous));
      }
      let resolved;
      if (isTest) {
        const account = await admin.auth().getUser(actor.uid);
        const email = normalizeEmail(account.email);
        if (account.disabled || !account.emailVerified || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) error('Verify your own admin email before sending a test.');
        resolved = { recipients: { [hash(email)]: { email, userId: actor.uid, state: 'pending', attempts: 0 } }, totalUsers: 1, label: 'Test to initiating administrator' };
      } else {
        resolved = await resolveAudience(db, draft.audience);
        if (!resolved.count) error('There are no eligible recipients in this audience.');
        if (body.audienceFingerprint !== fingerprint(content, draft.audience, resolved, rendered)) error('The message or audience changed. Preview it again before sending.', 409);
        if (!validId(body.testJobId)) error('Send and review a test email for this saved version first.');
        const test = await jobs.doc(body.testJobId).get();
        const testJob = test.data();
        if (!test.exists || !testJob.isTest || testJob.createdBy !== actor.uid || testJob.draftId !== draftId ||
          testJob.draftRevision !== revision || testJob.templateVersion !== rendered.templateVersion ||
          testJob.html !== rendered.html || testJob.text !== rendered.text || Object.values(testJob.recipients).length !== 1 ||
          !Object.values(testJob.recipients).every(recipient => recipient.state === 'sent')) {
          error('A successful test to your own admin email is required for this saved version.');
        }
      }
      const job = { subject: isTest ? `[TEST] ${content.subject}` : content.subject, html: rendered.html, text: rendered.text,
        purpose: 'general', eventId: null, isTest, draftId, draftRevision: revision, templateVersion: rendered.templateVersion,
        audienceLabel: resolved.label, recipients: resolved.recipients, totalUsers: resolved.totalUsers,
        audienceFingerprint: isTest ? null : body.audienceFingerprint,
        excludedCount: resolved.excluded || 0, totalSelected: resolved.totalSelected || 1,
        createdBy: actor.uid, createdAt: now(), updatedAt: now() };
      jobSize(job);
      await db.runTransaction(async tx => {
        const savedDraft = await tx.get(drafts.doc(draftId));
        const savedJob = await tx.get(jobs.doc(jobId));
        if (savedDraft.data()?.revision !== revision || savedDraft.data()?.archived) error('The draft changed before sending. Reopen it.', 409);
        if (!savedJob.exists) {
          if (!isTest && savedDraft.data().sendJobId) error('The original saved send is missing. Review its history.', 409);
          tx.set(jobs.doc(jobId), job);
          if (!isTest) tx.update(drafts.doc(draftId), { sendJobId: jobId, updatedAt: now() });
        } else if (savedJob.data().draftId !== draftId || savedJob.data().draftRevision !== revision ||
          savedJob.data().isTest !== isTest || (isTest && savedJob.data().createdBy !== actor.uid)) error('The send changed. Review its history.', 409);
      });
      return res.json(summarize(jobId, (await jobs.doc(jobId).get()).data()));
    } catch (failure) {
      if (!failure.status) console.error('Broadcast operation failed:', failure);
      return res.status(failure.status || 500).json({ error: failure.status ? failure.message : 'The broadcast operation could not be confirmed. Reload the saved draft or history before retrying.' });
    }
  } };
};
