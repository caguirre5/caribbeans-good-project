const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../docs/backend/Backend Str/Main/routes/emailRoutes.js'), 'utf8');
const id = '11111111-1111-4111-8111-111111111111';
const cycle = '22222222-2222-4222-8222-222222222222';
const key = `private-media/files/${id}/33333333-3333-4333-8333-333333333333.jpg`;
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0xff, 0xd9]);
const email = { orderId: 'order-1', mediaId: id, subject: 'Ready caf\u00e9 #O-42', html: '<p>Your order is ready.</p>' };

function setup(Composer) {
  const data = new Map(), calls = { plain: [], raw: [], storage: [], composer: [], config: [], requires: [] };
  const state = { rawError: null, storageError: null, plainError: null, failSentCommit: null, onGet: null, waitRaw: null };
  data.set('users/admin', { roles: ['admin'], isActive: true });
  data.set('users/customer', { roles: ['member'], isActive: true });
  data.set('orders/order-1', { status: 'handoff', customerEmail: 'customer@example.test', orderNoShort: 'O-42',
    activeDispatchPhotoId: id, dispatchCycleId: cycle, deliveryMethod: 'pickup', trackingNumber: null });
  data.set(`mediaFiles/${id}`, { id, purpose: 'order_dispatch_photo', ownerId: 'order-1', cycleId: cycle,
    bucket: 'private-bucket', state: 'ready', fileKey: key });
  data.set(`orders/order-1/dispatchPhotos/${id}`, { id, mediaId: id, cycleId: cycle });
  const snapshot = key => ({ exists: data.has(key), data: () => structuredClone(data.get(key)) });
  const doc = key => ({ key, get: async () => snapshot(key), collection: name => collection(`${key}/${name}`) });
  const collection = key => ({ doc: id => doc(`${key}/${id}`) });
  let queue = Promise.resolve();
  const db = { collection, runTransaction: work => {
    const run = queue.then(async () => {
      const writes = [];
      const value = await work({ get: async ref => snapshot(ref.key), update: (ref, patch) => writes.push([ref.key, { ...data.get(ref.key), ...structuredClone(patch) }]) });
      const sent = writes.some(([p, value]) => p.startsWith('mediaFiles/') && value.notification?.status === 'sent');
      const failure = sent && state.failSentCommit; if (failure) state.failSentCommit = null;
      if (failure === 'before') throw new Error('Firestore unavailable');
      writes.forEach(([key, value]) => data.set(key, value));
      if (failure === 'after') throw new Error('Commit response lost');
      return value;
    }); queue = run.catch(() => {}); return run;
  } };
  const ses = { config: { region: 'eu-west-2', credentials: { testOnly: true }, maxRetries: 3 }, endpoint: { hostname: 'email.eu-west-2.amazonaws.com' },
    sendEmail: params => ({ promise: async () => { calls.plain.push(params); if (state.plainError) throw state.plainError; return { MessageId: 'plain-message' }; } }),
  };
  class FakeComposer {
    constructor(options) { calls.composer.push(options); }
    compile() { return { build: callback => callback(null, Buffer.from('test MIME message')) }; }
  }
  class FakeSES {
    constructor(config) { calls.config.push(config); }
    sendRawEmail(params) { return { promise: async () => { calls.raw.push(params); if (state.waitRaw) await state.waitRaw; if (state.rawError) throw state.rawError; return { MessageId: 'photo-message' }; } }; }
  }
  const environment = { PRIVATE_MEDIA_BUCKET: 'private-bucket' };
  const routes = [];
  const router = { post: (url, handler) => routes.push({ url, handler }) };
  const s3 = { getObject: params => ({ promise: async () => {
    calls.storage.push(params); state.onGet?.(); if (state.storageError) throw state.storageError; return { Body: jpeg };
  } }) };
  vm.runInNewContext(source, { module: { exports: {} }, process: { env: environment }, Buffer,
    console: { error() {}, log() {} }, require: name => {
      calls.requires.push(name);
      if (name === 'express') return { Router: () => router };
      if (name === 'node:crypto' || name === 'crypto') return crypto;
      if (name === 'firebase-admin') return { firestore: () => db, auth: () => ({ verifyIdToken: async token => {
        if (!['admin', 'customer', 'claimAdmin'].includes(token)) throw new Error('Invalid token');
        return { uid: token, ...(token === 'claimAdmin' ? { admin: true } : {}) };
      } }) };
      if (name === '../config/awsConfig') return { s3, ses };
      if (name === 'aws-sdk') return { SES: FakeSES };
      if (name === 'nodemailer/lib/mail-composer') return Composer || FakeComposer;
      throw new Error(`Unexpected dependency ${name}`);
    },
  });
  calls.requires.length = 0;
  const invoke = async (url, body = email, token = 'admin') => {
    let status = 200, response;
    const res = { set() {}, status: code => { status = code; return res; }, send: value => { response = value; }, json: value => { response = structuredClone(value); } };
    await routes.find(route => route.url === url).handler({ body, headers: token ? { authorization: `Bearer ${token}` } : {} }, res);
    return { status, body: response };
  };
  return { data, calls, state, ses, request: (...args) => invoke('/sendCustomEmailWithPhoto', ...args),
    legacy: (...args) => invoke('/sendCustomEmail', ...args), environment, routes, notification: () => data.get(`mediaFiles/${id}`).notification };
}

test('retains only the five original endpoints; photo notifications use the existing HTML route', () => {
  const api = setup(); assert.equal(api.routes.length, 5);
  assert.equal(api.routes.filter(route => route.url === '/sendCustomEmailWithPhoto').length, 0);
  assert.equal(api.routes.filter(route => route.url === '/sendCustomEmail').length, 1);
});
test('all five original email handlers are unchanged, including custom, welcome and bulk mail', () => {
  const expected = {
    '/sendWelcomeEmail': 'b8827fd637a91163a6fe8bf9745d3e274754034fc49debc66bf8005a34f6f23e',
    '/sendEmailMessage': 'b7e2dca4c7137e37f118c66eaf75025584676cc93560ee8146108c7935a448e4',
    '/sendAccessRequestEmail': 'f2f329dc8c00f5414bea56eafb55febd5c020bef89da85d742aa121dbd6ed8aa',
    '/sendCustomEmail': 'b9143cc085050f881c706fcd35685bec40d54f39ed586cbcbfb585116b1e67de',
    '/sendCustomEmailToAllUsers': 'eba6530507bcf974419f3836aabea6c61886e3e59b5607aeccd19f1e0ac6ec7f',
  };
  const ast = ts.createSourceFile('emailRoutes.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  for (const statement of ast.statements) {
    const call = statement.expression;
    if (!call || !ts.isCallExpression(call) || call.expression.getText(ast) !== 'router.post') continue;
    const url = call.arguments[0].text;
    if (url in expected) assert.equal(crypto.createHash('sha256').update(call.getText(ast).replace(/\r\n/g, '\n')).digest('hex'), expected[url], url);
  }
});
test('plain HTML emails preserve the exact existing request/response without new dependencies or guards', async () => {
  const api = setup(); const response = await api.legacy({ recipientEmail: 'other@example.test', subject: 'Hello', html: '<b>Hi</b>' }, null);
  assert.equal(response.status, 200); assert.equal(response.body, 'Custom email sent');
  assert.deepEqual(JSON.parse(JSON.stringify(api.calls.plain[0])), {
    Source: 'info@caribbeangoods.co.uk', Destination: { ToAddresses: ['other@example.test'] },
    Message: { Subject: { Data: 'Hello', Charset: 'UTF-8' }, Body: { Html: { Data: '<b>Hi</b>', Charset: 'UTF-8' } } },
  });
  assert.equal(api.calls.requires.length, 0); assert.equal(api.calls.raw.length, 0);
});
test('legacy missing fields and SES failures retain their old status/messages', async () => {
  const api = setup(); assert.equal((await api.legacy({ recipientEmail: 'x' })).status, 400);
  api.state.plainError = new Error('failed');
  const response = await api.legacy({ recipientEmail: 'x', subject: 's', html: 'h' });
  assert.equal(response.status, 500); assert.equal(response.body, 'Error sending custom email');
});
test('HTML with an embedded remote photo is sent by original sendEmail without MIME dependencies', async () => {
  const api = setup();
  const html = '<p>Your order is ready.</p><img src="https://private.s3.eu-west-2.amazonaws.com/photo.jpg?signature=test" alt="Order photo">';
  assert.equal((await api.legacy({recipientEmail:'customer@example.test',subject:'Ready',html})).status,200);
  assert.equal(api.calls.plain[0].Message.Body.Html.Data,html);
  assert.equal(api.calls.raw.length,0); assert.equal(api.calls.requires.length,0);
});
