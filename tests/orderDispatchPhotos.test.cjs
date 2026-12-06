const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');

const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils/orderDispatchPhotos.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
function load(overrides = {}) {
  const module = { exports: {} };
  const globals = { Error, File, Blob, FormData, URL, crypto: webcrypto,
    FileReader: class { readAsDataURL(file) { file.arrayBuffer().then(bytes => { this.result = `data:${file.type};base64,${Buffer.from(bytes).toString('base64')}`; this.onload(); }); } }, ...overrides };
  vm.runInNewContext(compiled, { ...globals, exports: module.exports, module });
  return module.exports;
}
const { dispatchPhotoPatch, performOrderStatusChange, validatePhotoFile } = load();
const statuses = ['pending', 'processing', 'handoff', 'completed', 'cancelled'];
const current = { activeDispatchPhotoId: 'old-photo', dispatchCycleId: 'old-cycle' };
const plain = value => JSON.parse(JSON.stringify(value));

for (const before of statuses) {
  for (const after of statuses) {
    test(`photo lifecycle ${before} -> ${after}`, () => {
      const patch = dispatchPhotoPatch({ status: before, ...current }, after);
      const sameDispatch = ['handoff', 'completed'].includes(before) && ['handoff', 'completed'].includes(after);
      assert.deepEqual(plain(patch), sameDispatch ? {} : { activeDispatchPhotoId: null, dispatchCycleId: null });
      assert.deepEqual(plain(dispatchPhotoPatch({ status: before }, after)), {}, 'legacy orders keep their old schema');
      assert.deepEqual(current, { activeDispatchPhotoId: 'old-photo', dispatchCycleId: 'old-cycle' }, 'never mutate history');
    });
  }
}
test('a selected new photo replaces only the active reference, never old history', () => {
  assert.deepEqual(plain(dispatchPhotoPatch({ status: 'pending', ...current }, 'handoff', { id: 'new', cycleId: 'cycle-2' })), {
    activeDispatchPhotoId: 'new', dispatchCycleId: 'cycle-2',
  });
  for (const status of statuses.filter(value => value !== 'handoff')) {
    assert.throws(() => dispatchPhotoPatch({ status: 'pending' }, status, { id: 'new', cycleId: 'cycle-2' }), /only/);
  }
});
test('no photo and no email preserve the existing update-only workflow', async () => {
  const calls = [];
  const result = await performOrderStatusChange({ update: async () => { calls.push('update'); } });
  assert.deepEqual(calls, ['update']); assert.equal(result.emailError, null);
});
test('no photo uses the existing email callback after updating', async () => {
  const calls = [];
  await performOrderStatusChange({ update: async () => { calls.push('update'); }, notify: async () => { calls.push('email'); } });
  assert.deepEqual(calls, ['update', 'email']);
});
test('photo upload precedes status/stock and email follows both', async () => {
  const calls = [];
  await performOrderStatusChange({ upload: async () => { calls.push('upload'); }, update: async () => { calls.push('stock/status'); }, notify: async () => { calls.push('email'); } });
  assert.deepEqual(calls, ['upload', 'stock/status', 'email']);
});
test('upload failure never mutates inventory/status or sends email', async () => {
  let mutations = 0;
  await assert.rejects(performOrderStatusChange({ upload: async () => { throw new Error('S3 failed'); }, update: async () => { mutations++; }, notify: async () => { mutations++; } }), /S3 failed/);
  assert.equal(mutations, 0);
});
test('status failure does not send mail; already uploaded evidence is not deleted', async () => {
  const calls = [];
  await assert.rejects(performOrderStatusChange({ upload: async () => { calls.push('upload'); }, update: async () => { throw new Error('stock failed'); }, notify: async () => { calls.push('email'); } }), /stock failed/);
  assert.deepEqual(calls, ['upload']);
});
test('email failure reports order success separately; retry does not repeat stock', async () => {
  let mutations = 0, attempts = 0;
  const notify = async () => { if (++attempts === 1) throw new Error('SES rejected'); };
  const result = await performOrderStatusChange({ update: async () => { mutations++; }, notify });
  assert.match(result.emailError.message, /SES/);
  await notify();
  assert.equal(mutations, 1); assert.equal(attempts, 2);
});
test('photo without notification still uploads and updates', async () => {
  const calls = [];
  await performOrderStatusChange({ upload: async () => { calls.push('upload'); }, update: async () => { calls.push('update'); } });
  assert.deepEqual(calls, ['upload', 'update']);
});
test('photo input type and size limits', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) validatePhotoFile({ type, size: 1024 });
  for (const type of ['image/heic', 'image/svg+xml', 'text/html', '']) assert.throws(() => validatePhotoFile({ type, size: 1 }), /JPG/);
  for (const size of [0, 12 * 1024 * 1024 + 1]) assert.throws(() => validatePhotoFile({ type: 'image/jpeg', size }), /12 MB/);
});
test('browser preparation creates a compact JPEG and revokes its temporary URL', async () => {
  const revoked = [], draw = [];
  const canvas = { getContext: () => ({ fillRect() {}, drawImage: (...args) => draw.push(args) }), toBlob: cb => cb(new Blob(['jpg'], { type: 'image/jpeg' })) };
  const api = load({
    URL: { createObjectURL: () => 'blob:source', revokeObjectURL: url => revoked.push(url) },
    Image: class { naturalWidth = 3200; naturalHeight = 2400; async decode() {} },
    document: { createElement: () => canvas },
  });
  const file = await api.prepareDispatchPhoto(new File(['source'], 'original.png', { type: 'image/png' }));
  assert.equal(file.type, 'image/jpeg'); assert.equal(file.name, 'order-photo.jpg');
  assert.equal(canvas.width, 1600); assert.equal(canvas.height, 1200);
  assert.equal(draw.length, 1); assert.deepEqual(revoked, ['blob:source']);
});
test('bad image decoding still revokes the source URL', async () => {
  let revoked = false;
  const api = load({ URL: { createObjectURL: () => 'blob:source', revokeObjectURL: () => { revoked = true; } }, Image: class { async decode() { throw new Error('bad image'); } } });
  await assert.rejects(api.prepareDispatchPhoto(new File(['invalid'], 'bad.jpg', { type: 'image/jpeg' })), /bad image/);
  assert.equal(revoked, true);
});
const photoId='11111111-1111-4111-8111-111111111111';
const fileKey=`OrderPhotos/${photoId}.jpg`;
const photoUrl=`https://caribbeangoods-content-s3.s3.eu-west-2.amazonaws.com/${fileKey}`;
test('photo API uses only simple upload and delete routes, with authentication', async () => {
  const calls=[];
  const api=load({fetch:async(url,options)=>{calls.push({url,options});return {ok:true,json:async()=>({fileKey,s3Url:photoUrl})}}}).createDispatchPhotoApi({endpoint:'https://api.test/',getToken:async()=>'valid-token'});
  const photo=await api.upload(photoId,'cycle-id',new File(['jpg'],'x.jpg',{type:'image/jpeg'}),'admin');
  assert.equal(photo.url,photoUrl);assert.equal(photo.id,photoId);assert.equal(photo.uploadedBy,'admin');
  const body=JSON.parse(calls[0].options.body);
  assert.equal(body.photoId,photoId);assert.equal(body.contentType,'image/jpeg');assert.equal(body.fileContent,'data:image/jpeg;base64,anBn');
  await api.remove(fileKey);
  assert.deepEqual(calls.map(x=>[x.url,x.options.method]),[['https://api.test/s3/uploadOrderPhoto','PUT'],['https://api.test/s3/deleteOrderPhoto','DELETE']]);
  assert.ok(calls.every(call=>call.options.headers.Authorization==='Bearer valid-token'));
});
test('photo API rejects errors and unexpected storage references', async () => {
  const make=respond=>load({fetch:async()=>respond}).createDispatchPhotoApi({endpoint:'https://api.test',getToken:async()=>'token'});
  const file=new File(['jpg'],'x.jpg',{type:'image/jpeg'});
  await assert.rejects(make({ok:false,json:async()=>({message:'Upload rejected'})}).upload(photoId,'cycle',file,'admin'),/Upload rejected/);
  await assert.rejects(make({ok:true,json:async()=>({fileKey,s3Url:'https://attacker.test/x'})}).upload(photoId,'cycle',file,'admin'),/invalid image reference/);
});
test('stored photos must reference the correct bucket, folder and photo ID',()=>{
  const {isDispatchPhoto}=load();
  const photo={id:photoId,cycleId:'cycle',createdAt:new Date().toISOString(),fileKey,url:photoUrl};
  assert.equal(isDispatchPhoto(photo),true);
  for(const change of [{fileKey:'TeamMembers/x.jpg'},{url:'javascript:alert(1)'},{url:photoUrl+'?unexpected=1'},{id:'different'},{createdAt:'bad'}])assert.equal(isDispatchPhoto({...photo,...change}),false);
});
test('HTML embeds the photo without attachment, private API, or expiration wording', () => {
  const { addOrderPhotoToEmail } = load();
  const html=addOrderPhotoToEmail('<html><body><p>Ready</p></body></html>',photoUrl,'https://caribbeangoods.co.uk/Portal?tab=my-orders');
  assert.match(html,/<p>Ready<\/p>/);assert.match(html,/<img src="https:/);assert.match(html,/Portal\?tab=my-orders/);
  assert.ok(html.indexOf('Your order photo')<html.indexOf('</body>'));assert.doesNotMatch(html,/data:image|cid:|temporary|expires/);
  assert.throws(()=>addOrderPhotoToEmail('','https://attacker.test/photo','https://site.test'),/Invalid/);
});
