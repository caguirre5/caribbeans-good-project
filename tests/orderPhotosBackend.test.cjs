const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../docs/backend/Backend Str/Main/routes/s3Routes.js'), 'utf8');
const id = '11111111-1111-4111-8111-111111111111';
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 0xff, 0xd9]);
const input = { photoId: id, fileName: 'order-photo.jpg', contentType: 'image/jpeg', fileContent: 'data:image/jpeg;base64,' + bytes.toString('base64') };
function setup() {
  const routes = new Map(), calls = [], requires = [];
  const users = { admin: { roles: ['admin'] }, owner: { roles: ['owner'] }, developer: { roles: ['developer'] }, customer: { roles: ['user'] } };
  const state = { failUpload: false, failDelete: false };
  const s3 = {
    putObject: params => ({ promise: async () => { calls.push(['put', params]); if (state.failUpload) throw new Error('Storage failed'); } }),
    deleteObject: params => ({ promise: async () => { calls.push(['delete', params]); if (state.failDelete) throw new Error('Storage failed'); } }),
  };
  const router = { put: (url, handler) => routes.set('PUT ' + url, handler), delete: (url, handler) => routes.set('DELETE ' + url, handler) };
  vm.runInNewContext(source, { module: { exports: {} }, Buffer, console: { log() {}, error() {} }, require: name => {
    requires.push(name);
    if (name === 'express') return { Router: () => router };
    if (name === 'uuid') return { v4: () => id };
    if (name === '../config/awsConfig') return { s3 };
    if (name === 'firebase-admin') return {
      auth: () => ({ verifyIdToken: async token => { if (!users[token]) throw new Error('Invalid token'); return { uid: token }; } }),
      firestore: () => ({ collection: () => ({ doc: uid => ({ get: async () => ({ exists: !!users[uid], data: () => users[uid] }) }) }) }),
    };
    throw new Error('Unexpected dependency: ' + name);
  } });
  const request = async (method, url, body, token = 'admin') => {
    let status = 200, result;
    const res = { status: value => { status = value; return res; }, json: value => { result = value; }, send: value => { result = value; } };
    await routes.get(`${method} ${url}`)({ body, headers: token ? { authorization: 'Bearer ' + token } : {} }, res);
    return { status, body: result };
  };
  return { routes, calls, requires, users, state, upload: (body = input, token) => request('PUT', '/uploadOrderPhoto', body, token),
    remove: (fileKey = `OrderPhotos/${id}.jpg`, token) => request('DELETE', '/deleteOrderPhoto', { fileKey }, token) };
}
test('only two simple order-photo routes are added; all three legacy S3 routes remain', () => {
  const api = setup();
  assert.deepEqual([...api.routes.keys()], ['PUT /uploadTeamMemberPhoto', 'DELETE /deleteTeamMemberPhoto', 'DELETE /deleteContractFile', 'PUT /uploadOrderPhoto', 'DELETE /deleteOrderPhoto']);
});
test('upload reuses existing S3 bucket in OrderPhotos and returns a permanent URL', async () => {
  const api = setup(), result = await api.upload();
  assert.equal(result.status, 200);
  const params = api.calls[0][1];
  assert.equal(params.Bucket, 'caribbeangoods-content-s3'); assert.equal(params.Key, `OrderPhotos/${id}.jpg`);
  assert.equal(params.ContentType, 'image/jpeg'); assert.equal(params.ACL, undefined);
  assert.deepEqual(params.Body, bytes); assert.equal(result.body.fileKey, params.Key);
  assert.equal(result.body.s3Url, `https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/OrderPhotos/${id}.jpg`);
  assert.ok(!api.requires.some(name => ['sharp', 'jpeg-js', 'nodemailer', 'node:crypto'].includes(name)));
});
test('staff roles work without new permissions or dependencies; inactive accounts do not', async () => {
  const api = setup();
  for (const role of ['admin', 'owner', 'developer']) assert.equal((await api.upload(input, role)).status, 200);
  api.users.admin.isActive = false; assert.equal((await api.upload()).status, 403);
});
test('upload and deletion reject unauthenticated clients and normal customers', async () => {
  for (const [token, status] of [[null, 401], ['invalid', 401], ['customer', 403]]) {
    const api = setup(); assert.equal((await api.upload(input, token)).status, status);
    assert.equal((await api.remove(undefined, token)).status, status); assert.equal(api.calls.length, 0);
  }
});
test('invalid types, missing content, unsafe IDs and oversized files cannot reach S3', async () => {
  for (const patch of [{ contentType: 'image/svg+xml' }, { fileContent: '' }, { photoId: '../TeamMembers/x' },
    { fileContent: 'data:image/jpeg;base64,' + Buffer.from('not an image').toString('base64') },
    { fileContent: 'data:image/jpeg;base64,' + Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') }]) {
    const api = setup(); assert.equal((await api.upload({ ...input, ...patch })).status, 400); assert.equal(api.calls.length, 0);
  }
});
test('retry uses the same photo key and does not need a media registry', async () => {
  const api = setup(); await api.upload(); await api.upload();
  assert.equal(api.calls[0][1].Key, api.calls[1][1].Key);
});
test('deletion can only target OrderPhotos; other folders and arbitrary URLs are rejected', async () => {
  const api = setup(); assert.equal((await api.remove()).status, 200);
  assert.equal(api.calls[0][1].Bucket, 'caribbeangoods-content-s3');
  for (const fileKey of ['TeamMembers/x.jpg', 'contracts/file.pdf', 'OrderPhotos/../contracts/file.pdf', 'https://example.test/x', '']) {
    assert.equal((await api.remove(fileKey)).status, 400);
  }
  assert.equal(api.calls.length, 1);
});
test('storage failures report an actionable upload/delete error', async () => {
  const api = setup(); api.state.failUpload = true;
  assert.equal((await api.upload()).status, 500); api.state.failDelete = true;
  assert.equal((await api.remove()).status, 500);
});
