const { createHash } = require('node:crypto');
const { renderCustomerEmail } = require('./customerEmailTemplate');
const { renderInternalEmail } = require('./internalEmailTemplate');

const STAFF = ['caguirre.dt@gmail.com', 'info@caribbeangoods.co.uk', 'touillonoceane@gmail.com'];
const email = value => String(value || '').trim().toLowerCase();
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const fail = (message, status = 400) => { const error = new Error(message); error.status = status; throw error; };
const text = (value, limit = 200) => {
  if (typeof value !== 'string' || value.length > limit) fail('Some fields are missing or too long.');
  return value.trim();
};
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paragraph = value => `<p style="margin:0 0 22px;font-size:16px;line-height:1.75;color:#343a37;">${escape(value).replace(/\n/g, '<br>')}</p>`;
const activeAdmin = user => user?.isActive === true && user.disabled !== true &&
  Array.isArray(user.roles) && user.roles.some(role => role === 'admin' || role === 'developer');
const summary = (id, data) => ({ id, requestNo: data.requestNo, notifications: data.notifications, customerUid: data.customerUid ?? null });

function normalize(input = {}) {
  if (!validId(input.requestId) || (input.customerUid !== null && !validId(input.customerUid)) || typeof input.notifyCustomer !== 'boolean') {
    fail('Choose a customer and confirm the notification preference.');
  }
  const address = Object.fromEntries(['line1', 'line2', 'city', 'region', 'postcode', 'country'].map(key => [key, text(input.address?.[key], 250)]));
  const customerEmail = email(text(input.customerEmail, 254));
  const customerName = text(input.customerName);
  if (!customerName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail) || /[\r\n]/.test(customerEmail) ||
    !address.line1 || !address.city || !address.postcode || !address.country || !['Green', 'Roasted'].includes(input.sampleType)) {
    fail('Complete the customer details, shipping address and sample type.');
  }
  if (!Array.isArray(input.items) || !input.items.length || input.items.some(item => !item || !validId(item.inventoryItemId) ||
    !Number.isSafeInteger(item.quantity) || item.quantity < 1) || new Set(input.items.map(item => item.inventoryItemId)).size !== input.items.length) {
    fail('Choose coffees with positive whole quantities and no duplicate coffees.');
  }
  const items = input.items.map(({ inventoryItemId, quantity }) => ({ inventoryItemId, quantity }));
  if (!Number.isSafeInteger(items.reduce((sum, item) => sum + item.quantity, 0))) fail('The sample quantity is too large.');
  return { requestId: input.requestId, customerUid: input.customerUid, customerName, customerEmail,
    company: text(input.company), phone: text(input.phone, 80), address, notes: text(input.notes, 4000),
    sampleType: input.sampleType, items, notifyCustomer: input.notifyCustomer };
}

function sampleEmails(data) {
  const address = Object.values(data.address).filter(Boolean).join('\n');
  const details = data.items.map(item => `${item.quantity} x ${item.varietyName}\nFarm: ${item.farm}\nRegion: ${item.region}\nProcess: ${item.process}\nHarvest year: ${item.harvestYear}\nTasting notes: ${item.tastingNotes}`).join('\n\n');
  const internal = renderInternalEmail({ category: 'Samples', title: 'New sample request',
    summary: 'An administrator has created a sample request pending dispatch.',
    rows: [{ label: 'Request reference', value: data.requestNo, emphasis: true }, { label: 'Customer', value: data.customerName },
      { label: 'Email', value: data.customerEmail }, { label: 'Company', value: data.company || '-' },
      { label: 'Phone', value: data.phone || '-' }, { label: 'Sample type', value: data.sampleType },
      { label: 'Total samples', value: String(data.totalSamples) }, { label: 'Created by', value: data.createdByEmail }],
    sections: [{ title: 'Shipping address', body: address }, { title: 'Samples requested', body: details },
      ...(data.notes ? [{ title: 'Notes', body: data.notes }] : [])], actionLabel: 'Review sample request' });
  const messages = STAFF.map(recipientEmail => ({ recipientEmail, subject: `New sample request ${data.requestNo} from ${data.customerName}`,
    html: internal.html, text: internal.text }));
  if (data.notifyCustomer) {
    // Guest contacts receive the same identity/footer, without an unusable portal link.
    const body = paragraph(`Hi ${data.customerName}, your sample request has been created by our team and is pending dispatch.`) +
      paragraph(`Request reference: ${data.requestNo}\nSample type: ${data.sampleType}\nTotal samples: ${data.totalSamples}`) +
      paragraph(`Shipping address\n${address}`) + paragraph(`Samples requested\n${details}`) +
      (data.notes ? paragraph(`Notes\n${data.notes}`) : '') + paragraph('If you need to adjust anything, simply reply to this email.') +
      (data.customerUid ? '<p><a href="https://www.caribbeangoods.co.uk/Portal" style="color:#19462b;">View the portal</a></p>' : '');
    messages.push({ recipientEmail: data.customerEmail, subject: "We've received your sample request",
      html: renderCustomerEmail({ subject: "We've received your sample request", html: body,
        customerTemplate: { version: 'customer-v1', heading: 'We have received your sample request', kicker: 'Your samples' } }),
      text: `Hi ${data.customerName},\n\nYour sample request ${data.requestNo} is pending dispatch.\nType: ${data.sampleType}\n\n${address}\n\n${details}\n\n${data.notes}\n\nReply to this email if you need help.\nThe Caribbean Goods Team` });
  }
  return messages;
}

module.exports = function createAdminSampleHandler({ admin, ses, sender }) {
  const getSender = () => {
    if (!sender) {
      const AWS = require('aws-sdk');
      sender = new AWS.SES({ region: ses.config.region, credentials: ses.config.credentials, credentialProvider: ses.config.credentialProvider,
        endpoint: ses.endpoint, maxRetries: 0, httpOptions: { connectTimeout: 3000, timeout: 10000 } });
    }
    return sender;
  };
  return async (req, res) => {
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    if (!token) return res.status(401).json({ error: 'Please sign in.' });
    const db = admin.firestore();
    let actor;
    try { actor = await admin.auth().verifyIdToken(token, true); }
    catch { return res.status(401).json({ error: 'Could not verify your session.' }); }
    try {
      const actorRef = db.collection('users').doc(actor.uid);
      if (!activeAdmin((await actorRef.get()).data())) fail('Only active administrators can manage sample requests.', 403);
      const body = req.body || {};
      if (body.action === 'customers') {
        const users = await db.collection('users').get();
        return res.json({ customers: users.docs.filter(doc => doc.data().disabled !== true && doc.data().isActive === true && email(doc.data().email)).map(doc => {
          const user = doc.data();
          return { uid: doc.id, email: email(user.email), name: String(user.name || user.displayName || [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email),
            company: String(user.company || user.companyName || user.businessName || ''), phone: String(user.phone || '') };
        }) });
      }
      if (!validId(body.requestId)) fail('Invalid request reference.');
      const ref = db.collection('sampleRequests').doc(body.requestId);
      if (body.action === 'status') {
        const snapshot = await ref.get();
        if (!snapshot.exists) fail('The request has not been saved yet.', 404);
        return res.json(summary(ref.id, snapshot.data()));
      }
      if (body.action === 'link') {
        if (!validId(body.customerUid) || body.confirmed !== true) fail('Confirm the account to link.');
        await db.runTransaction(async tx => {
          const [account, request, operator] = await Promise.all([tx.get(db.collection('users').doc(body.customerUid)), tx.get(ref), tx.get(actorRef)]);
          if (!activeAdmin(operator.data())) fail('Administrator access changed.', 403);
          if (!account.exists || account.data().isActive !== true || account.data().disabled === true || account.data().emailVerified !== true) fail('Choose an active, verified customer account.');
          if (!request.exists || request.data().source !== 'admin') fail('Only an administrative sample request can be linked.');
          const current = request.data();
          if (current.customerUid === body.customerUid) return;
          if (current.customerUid || email(account.data().email) !== email(current.customerEmail)) fail('Choose the verified account with the same customer email.');
          let identity;
          try { identity = await admin.auth().getUserByEmail(email(current.customerEmail)); }
          catch (error) { if (error.code === 'auth/user-not-found') fail('This customer has not registered an account yet.'); throw error; }
          if (identity.uid !== body.customerUid || identity.disabled === true) fail('This email does not match the active account identity.');
          tx.update(ref, { customerUid: body.customerUid, linkedBy: actor.uid, linkedAt: admin.firestore.FieldValue.serverTimestamp(), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
          tx.set(db.collection('systemLogs').doc(), { action: 'sample.customer.link', level: 'info', status: 'success', actorUid: actor.uid,
            targetType: 'sampleRequest', targetId: ref.id, after: { customerUid: body.customerUid }, createdAt: admin.firestore.FieldValue.serverTimestamp() });
        });
        return res.json({ linked: true });
      }
      if (body.action !== 'create' || body.confirmed !== true) fail('Review and confirm the sample request.');
      const input = normalize(body);
      const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const saved = await db.runTransaction(async tx => {
        const [existing, operator] = await Promise.all([tx.get(ref), tx.get(actorRef)]);
        if (!activeAdmin(operator.data())) fail('Administrator access changed.', 403);
        if (existing.exists) {
          const data = existing.data();
          if (data.createdBy !== actor.uid || data.requestFingerprint !== fingerprint) fail('This reference belongs to a different request. Check the saved request.', 409);
          return { created: false, data };
        }
        let registeredAccount;
        try { registeredAccount = await admin.auth().getUserByEmail(input.customerEmail); }
        catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
        if (input.customerUid) {
          const account = await tx.get(db.collection('users').doc(input.customerUid));
          if (!registeredAccount || registeredAccount.uid !== input.customerUid || registeredAccount.disabled === true ||
            !account.exists || account.data().disabled === true || account.data().isActive !== true || email(account.data().email) !== input.customerEmail) fail('Select the active customer account matching this email.');
        } else if (registeredAccount) fail('This email belongs to a registered account. Select that customer instead. If it is inactive, review its access first.');
        const items = [];
        for (const item of input.items) {
          const coffee = await tx.get(db.collection('inventoryItems').doc(item.inventoryItemId));
          if (!coffee.exists || coffee.data().availableForSamples !== true) fail('A selected coffee is no longer available for samples.');
          const data = coffee.data();
          const fields = Object.fromEntries(['farm', 'region', 'variety', 'harvestYear', 'process', 'tastingNotes'].map(key => [key, String(data[key] ?? '').trim()]));
          const varietyName = `${fields.harvestYear ? `${fields.harvestYear} - ` : ''}${fields.variety}${fields.farm ? ` (${fields.farm})` : ''}`;
          items.push({ ...item, ...fields, varietyName });
        }
        const data = { requestNo: `S-${ref.id.slice(0, 8).toUpperCase()}`, createdBy: actor.uid, createdByEmail: String(actor.email || operator.data().email || ''),
          source: 'admin', customerUid: input.customerUid, customerName: input.customerName, customerEmail: input.customerEmail, company: input.company,
          phone: input.phone, address: input.address, notes: input.notes, sampleType: input.sampleType, items,
          totalSamples: items.reduce((sum, item) => sum + item.quantity, 0), status: 'pending', dispatchedAt: null, dispatchedBy: null,
          notifyCustomer: input.notifyCustomer, requestFingerprint: fingerprint, notifications: { status: 'pending' } };
        // This is a storage-size safeguard, not a six-sample business limit.
        if (Buffer.byteLength(JSON.stringify(data)) > 700000) fail('This request exceeds the storage size. Split it into separate requests.');
        const stamp = admin.firestore.FieldValue.serverTimestamp();
        tx.set(ref, { ...data, createdAt: stamp, updatedAt: stamp });
        tx.set(db.collection('systemLogs').doc(), { action: 'sample.request.create', level: 'info', status: 'success', actorUid: actor.uid,
          actorEmail: data.createdByEmail, targetType: 'sampleRequest', targetId: ref.id, targetLabel: data.requestNo,
          after: { customerUid: input.customerUid, totalSamples: data.totalSamples }, createdAt: stamp });
        return { created: true, data };
      });
      if (!saved.created) return res.json({ ...summary(ref.id, saved.data), created: false });
      // Only the successful creator sends. A replay or a lost response never sends again.
      let notifications;
      try {
        const messages = sampleEmails(saved.data);
        const failedRecipients = [];
        const uncertainRecipients = [];
        for (const message of messages) {
          try { await getSender().sendEmail({ Source: 'info@caribbeangoods.co.uk', Destination: { ToAddresses: [message.recipientEmail] },
            Message: { Subject: { Data: message.subject, Charset: 'UTF-8' }, Body: {
              Html: { Data: message.html, Charset: 'UTF-8' }, Text: { Data: message.text, Charset: 'UTF-8' } } } }).promise(); }
          catch (error) {
            failedRecipients.push(message.recipientEmail);
            if (!(error.statusCode >= 400 && error.statusCode < 500) && !['MessageRejected', 'Throttling', 'ThrottlingException',
              'InvalidParameterValue', 'AccessDenied', 'CredentialsError', 'MailFromDomainNotVerifiedException'].includes(error.code)) uncertainRecipients.push(message.recipientEmail);
          }
        }
        notifications = { status: uncertainRecipients.length ? 'unconfirmed' : failedRecipients.length === 0 ? 'sent' : failedRecipients.length === messages.length ? 'failed' : 'partial',
          failedRecipients, uncertainRecipients, attemptedAt: admin.firestore.FieldValue.serverTimestamp() };
        await ref.update({ notifications, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      } catch { notifications = { status: 'unconfirmed' }; }
      return res.json({ ...summary(ref.id, saved.data), notifications: { status: notifications.status }, created: true });
    } catch (error) {
      console.error('Administrative sample request failed:', error.code || error.status || 'unexpected');
      return res.status(error.status || 500).json({ error: error.status ? error.message : 'The result could not be confirmed. Check this request before trying again.' });
    }
  };
};
