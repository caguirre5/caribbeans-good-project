import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectFirestoreEmulator, deleteDoc, doc, getDoc, getFirestore,
  getDocs, query, where, collection, runTransaction, serverTimestamp, setDoc, updateDoc,
} from 'firebase/firestore';

const projectId = 'demo-caribbean-rules';
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!host || !/^127\.0\.0\.1:\d+$/.test(host)) {
  throw new Error('Run through emulators:exec with firebase.rules-test.json. Never run against production.');
}
const base = `http://${host}`;
const database = `projects/${projectId}/databases/(default)`;
const accounts = {
  user: ['user'], other: ['user'], admin: ['user', 'admin'],
  owner: ['user', 'owner', 'admin'], secondOwner: ['owner', 'admin'],
  developer: ['developer'], inactive: ['user'], claimAdmin: ['user'],
};
const clients = new Map();
const encode = (value) => {
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  if (typeof value === 'boolean') return { booleanValue: value };
  return { stringValue: value };
};
const account = (uid) => ({
  uid, email: `${uid}@example.com`, firstName: uid, lastName: 'Test',
  roles: accounts[uid], isActive: uid !== 'inactive',
  groups: [], companyIds: [], emailVerified: true, profileCompleted: false,
});

beforeEach(async () => {
  const clear = await fetch(`${base}/emulator/v1/${database}/documents`, { method: 'DELETE' });
  assert.ok(clear.ok, await clear.text());
  for (const uid of Object.keys(accounts)) {
    const response = await fetch(`${base}/v1/${database}/documents/users/${uid}`, {
      method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: Object.fromEntries(Object.entries(account(uid)).map(([key, value]) => [key, encode(value)])) }),
    });
    assert.ok(response.ok, await response.text());
  }
});

after(async () => {
  await Promise.all([...clients.values()].map(({ app }) => deleteApp(app)));
});

const dbFor = (uid) => {
  if (!clients.has(uid)) {
    const app = initializeApp({ projectId, apiKey: 'emulator-only' }, `rules-${uid}`);
    const db = getFirestore(app);
    const [hostname, port] = host.split(':');
    connectFirestoreEmulator(db, hostname, Number(port), {
      mockUserToken: { sub: uid, email: `${uid}@example.com`, ...(uid === 'claimAdmin' ? { admin: true } : {}) },
    });
    clients.set(uid, { app, db });
  }
  return clients.get(uid).db;
};
const updateAs = (actor, target, fields) => updateDoc(doc(dbFor(actor), 'users', target), fields);
const denied = (operation) => assert.rejects(operation, (error) => error.code === 'permission-denied');

for (const roles of [['admin'], ['developer'], ['owner', 'admin'], ['roaster']]) {
  test(`signup cannot grant ${roles.join('/')}`, async () => {
    const uid = 'signup';
    await denied(setDoc(doc(dbFor(uid), 'users', uid), {
      uid, email: `${uid}@example.com`, roles, isActive: false, profileCompleted: false,
    }));
  });
}
test('email/password and Google signup shapes work', async () => {
  for (const uid of ['signup', 'googleSignup']) {
    await setDoc(doc(dbFor(uid), 'users', uid), {
      uid, email: `${uid}@example.com`, firstName: 'New', lastName: 'User',
      roles: ['user'], createdAt: new Date(), isActive: false,
      emailVerified: true, profileCompleted: false,
      ...(uid === 'googleSignup' ? { photoURL: 'https://example.com/photo' } : {}),
    });
  }
});
for (const extra of [{ isActive: true }, { groups: ['Exclusive'] }, { companyIds: ['company'] }, { email: 'other@example.com' }, { uid: 'other' }]) {
  test(`signup cannot inject ${Object.keys(extra)[0]}`, async () => {
    await denied(setDoc(doc(dbFor('signup'), 'users', 'signup'), {
      uid: 'signup', email: 'signup@example.com', roles: ['user'],
      isActive: false, profileCompleted: false, ...extra,
    }));
  });
}
test('signup cannot create another user', async () => {
  await denied(setDoc(doc(dbFor('signup'), 'users', 'someoneElse'), {
    uid: 'someoneElse', email: 'signup@example.com', roles: ['user'],
    isActive: false, profileCompleted: false,
  }));
});
test('own normal profile edit works without an admin custom claim', async () => {
  await updateAs('user', 'user', {
    firstName: 'Edited', phoneNumber: '+44', title: 'Buyer', company: 'Free text only',
    companyWebsite: 'https://example.com', position: 'Buyer', profileCompleted: true,
  });
});
for (const fields of [
  { roles: ['user', 'admin'] }, { roles: ['user', 'owner', 'admin'] }, { roles: ['developer'] },
  { roles: ['user', 'roaster'] }, { groups: ['Exclusive'] }, { companyIds: ['company'] },
  { isActive: false }, { emailVerified: false }, { email: 'admin@example.com' }, { uid: 'admin' },
]) {
  test(`ordinary user cannot modify protected fields: ${JSON.stringify(fields)}`, async () => {
    await denied(updateAs('user', 'user', fields));
  });
}
test('ordinary user cannot edit another profile or roles', async () => {
  await denied(updateAs('user', 'other', { firstName: 'Hijacked' }));
  await denied(updateAs('user', 'other', { roles: ['admin'] }));
});
test('inactive user cannot approve itself', async () => {
  await denied(updateAs('inactive', 'inactive', { isActive: true }));
});
test('existing self-disable flow works but self-reactivation does not', async () => {
  await updateAs('user', 'user', { disabled: true, disabledAt: new Date().toISOString() });
  await denied(updateAs('user', 'user', { disabled: false }));
});
test('admin and developer can still manage groups, companies and activation', async () => {
  for (const actor of ['admin', 'developer', 'claimAdmin']) {
    await updateAs(actor, 'other', { groups: ['Exclusive'], companyIds: ['company'], isActive: true });
  }
});
test('admin can manage Roaster without changing existing privileged roles', async () => {
  await updateAs('admin', 'other', { roles: ['user', 'roaster'] });
  await updateAs('admin', 'owner', { roles: ['user', 'owner', 'admin', 'roaster'] });
});
test('admin cannot assign or revoke privileged roles, including on itself', async () => {
  await denied(updateAs('admin', 'other', { roles: ['user', 'admin'] }));
  await denied(updateAs('admin', 'owner', { roles: ['user', 'admin'] }));
  await denied(updateAs('admin', 'admin', { roles: ['user', 'admin', 'developer'] }));
});
test('developer can grant Owner and Admin atomically with its success log', async () => {
  const db = dbFor('developer');
  await runTransaction(db, async (transaction) => {
    const target = doc(db, 'users', 'other');
    await transaction.get(target);
    transaction.update(target, { roles: ['user', 'owner', 'admin'], updatedAt: serverTimestamp() });
    transaction.set(doc(db, 'systemLogs', 'role-test'), { action: 'users.role.grant', actorUid: 'developer' });
  });
  assert.deepEqual((await getDoc(doc(db, 'users', 'other'))).data().roles, ['user', 'owner', 'admin']);
});
test('owner can grant and revoke Admin on ordinary accounts', async () => {
  await updateAs('owner', 'other', { roles: ['user', 'admin'], updatedAt: serverTimestamp() });
  await updateAs('owner', 'other', { roles: ['user'], updatedAt: serverTimestamp() });
});
test('owner cannot grant Owner or modify Owner/Developer roles', async () => {
  await denied(updateAs('owner', 'other', { roles: ['user', 'owner', 'admin'] }));
  await denied(updateAs('owner', 'secondOwner', { roles: ['admin'] }));
  await denied(updateAs('owner', 'developer', { roles: ['developer', 'admin'] }));
});
test('developer cannot assign Developer or change its own privileged roles', async () => {
  await denied(updateAs('developer', 'other', { roles: ['developer'] }));
  await denied(updateAs('developer', 'developer', { roles: ['developer', 'admin'] }));
});
test('grant requires an active account and Owner requires Admin', async () => {
  await denied(updateAs('developer', 'inactive', { roles: ['user', 'admin'] }));
  await denied(updateAs('developer', 'other', { roles: ['user', 'owner'] }));
});
test('managed role updates cannot piggyback activation, identity or groups', async () => {
  await denied(updateAs('owner', 'inactive', { roles: ['user', 'admin'], isActive: true }));
  await denied(updateAs('developer', 'other', { roles: ['user', 'admin'], groups: ['Exclusive'] }));
  await denied(updateAs('admin', 'other', { email: 'owner@example.com' }));
});
test('developer can revoke Owner retaining Admin; Owner cannot remove its own Admin', async () => {
  await updateAs('developer', 'owner', { roles: ['user', 'admin'] });
  await denied(updateAs('secondOwner', 'secondOwner', { roles: ['owner'] }));
});
test('deleting ordinary accounts is administrative only; protected accounts cannot be deleted', async () => {
  await denied(deleteDoc(doc(dbFor('user'), 'users', 'other')));
  await denied(deleteDoc(doc(dbFor('admin'), 'users', 'owner')));
  await denied(deleteDoc(doc(dbFor('developer'), 'users', 'developer')));
  await deleteDoc(doc(dbFor('admin'), 'users', 'other'));
});

const sampleCoffee = {
  farm: 'Test Farm', region: 'Antigua', variety: 'Bourbon', harvestYear: '2026', process: 'Washed', tastingNotes: 'Chocolate',
  availableForSamples: true, isActive: false, availableBags: 0, reservedBags: 50, groupNames: [], allowedUserIds: [],
};
const sampleRequest = (inventoryIds = ['coffee']) => ({
  requestNo: 'S-RULETEST', createdBy: 'user', customerName: 'User', customerEmail: 'user@example.com', phone: '',
  address: { line1: '1 Road', line2: '', city: 'Glasgow', region: 'Scotland', postcode: 'G1', country: 'United Kingdom' },
  notes: '', sampleType: 'Green', totalSamples: inventoryIds.length, status: 'pending',
  createdAt: serverTimestamp(), updatedAt: serverTimestamp(), dispatchedAt: null, dispatchedBy: null, notifications: { status: 'pending' },
  items: inventoryIds.map(inventoryItemId => ({
    inventoryItemId, varietyName: '2026 - Bourbon (Test Farm)', farm: 'Test Farm', region: 'Antigua', variety: 'Bourbon',
    harvestYear: '2026', process: 'Washed', tastingNotes: 'Chocolate', quantity: 1,
  })),
});
const seedCoffee = (overrides = {}, id = 'coffee') => setDoc(doc(dbFor('admin'), 'inventoryItems', id), { ...sampleCoffee, ...overrides });

test('samples: public inactive and fully reserved coffee is readable and requestable without stock changes', async () => {
  await seedCoffee();
  await getDoc(doc(dbFor('user'), 'inventoryItems', 'coffee'));
  const visible = await getDocs(query(collection(dbFor('user'), 'inventoryItems'), where('availableForSamples', '==', true), where('groupNames', '==', [])));
  assert.deepEqual(visible.docs.map(item => item.id), ['coffee']);
  await setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest());
  const inventory = (await getDoc(doc(dbFor('admin'), 'inventoryItems', 'coffee'))).data();
  assert.equal(inventory.availableBags, 0);
  assert.equal(inventory.reservedBags, 50);
});
test('samples: same group permissions apply even when a coffee is inactive', async () => {
  await seedCoffee({ groupNames: ['Exclusive'], allowedUserIds: ['user'] });
  const visible = await getDocs(query(collection(dbFor('user'), 'inventoryItems'), where('availableForSamples', '==', true), where('allowedUserIds', 'array-contains', 'user')));
  assert.deepEqual(visible.docs.map(item => item.id), ['coffee']);
  await setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest());
});
test('samples: another group cannot read or request an enabled coffee', async () => {
  await seedCoffee({ groupNames: ['Private'], allowedUserIds: ['other'] });
  await denied(getDoc(doc(dbFor('user'), 'inventoryItems', 'coffee')));
  await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest()));
});
test('samples: group revocation before submission rejects the request', async () => {
  await seedCoffee({ groupNames: ['Exclusive'], allowedUserIds: ['user'] });
  await getDoc(doc(dbFor('user'), 'inventoryItems', 'coffee'));
  await updateDoc(doc(dbFor('admin'), 'inventoryItems', 'coffee'), { allowedUserIds: [] });
  await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest()));
});
test('samples: unchecked and absent Samples flag cannot create a request', async () => {
  await seedCoffee({ isActive: true, availableForSamples: false });
  await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest()));
  const { availableForSamples, ...legacy } = sampleCoffee;
  await setDoc(doc(dbFor('admin'), 'inventoryItems', 'coffee'), { ...legacy, isActive: true });
  await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest()));
});
test('samples: disabling a coffee after selection prevents saving it', async () => {
  await seedCoffee();
  await getDoc(doc(dbFor('user'), 'inventoryItems', 'coffee'));
  await updateDoc(doc(dbFor('admin'), 'inventoryItems', 'coffee'), { availableForSamples: false });
  await denied(getDoc(doc(dbFor('user'), 'inventoryItems', 'coffee')));
  await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest()));
});
test('samples: six zero-stock varieties can be requested within rule access limits', async () => {
  const ids = Array.from({ length: 6 }, (_, index) => `coffee-${index}`);
  for (const id of ids) await seedCoffee({}, id);
  await setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest(ids));
});
test('samples: inactive unmarked coffee stays private and active non-sample inventory remains readable', async () => {
  await seedCoffee({ availableForSamples: false });
  await denied(getDoc(doc(dbFor('user'), 'inventoryItems', 'coffee')));
  await updateDoc(doc(dbFor('admin'), 'inventoryItems', 'coffee'), { isActive: true });
  await getDoc(doc(dbFor('user'), 'inventoryItems', 'coffee'));
});

test('samples: non-string coffee metadata is rejected', async () => {
  await seedCoffee();
  for (const field of ['varietyName', 'farm', 'region', 'variety', 'harvestYear', 'process', 'tastingNotes']) {
    for (const value of [null, 42, true, {}, [], new Date()]) {
      const request = sampleRequest();
      request.items[0][field] = value;
      await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'invalid-metadata'), request));
    }
  }
});
test('samples: six authorized group coffees are requestable without stock', async () => {
  const ids = Array.from({ length: 6 }, (_, index) => `group-${index}`);
  for (const id of ids) await seedCoffee({ groupNames: ['Exclusive'], allowedUserIds: ['user'] }, id);
  await setDoc(doc(dbFor('user'), 'sampleRequests', 'test'), sampleRequest(ids));
});
test('samples: admin can request six exclusive coffees without group membership', async () => {
  const ids = Array.from({ length: 6 }, (_, index) => `admin-${index}`);
  for (const id of ids) await seedCoffee({ groupNames: ['Private'], allowedUserIds: [] }, id);
  await setDoc(doc(dbFor('admin'), 'sampleRequests', 'test'), {
    ...sampleRequest(ids), createdBy: 'admin', customerEmail: 'admin@example.com',
  });
});
test('samples: required fields cannot be replaced by unknown fields at any level', async () => {
  await seedCoffee();
  for (const field of Object.keys(sampleRequest())) {
    const request = sampleRequest(); delete request[field]; request.unknown = '';
    await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'invalid-schema'), request));
  }
  for (const field of Object.keys(sampleRequest().items[0])) {
    const request = sampleRequest(); delete request.items[0][field]; request.items[0].unknown = '';
    await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'invalid-schema'), request));
  }
  for (const field of Object.keys(sampleRequest().address)) {
    const request = sampleRequest(); delete request.address[field]; request.address.unknown = '';
    await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'invalid-schema'), request));
  }
});
test('samples: quantities and totals must still be valid and cannot exceed six', async () => {
  await seedCoffee();
  for (const quantity of [0, -1, 1.5, 7, '1']) {
    const request = sampleRequest(); request.items[0].quantity = quantity; request.totalSamples = quantity;
    await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'invalid-quantity'), request));
  }
  const request = sampleRequest(); request.totalSamples = 6;
  await denied(setDoc(doc(dbFor('user'), 'sampleRequests', 'invalid-total'), request));
});

test('order photos: only platform staff can read history; all browser writes are denied', async () => {
  const response = await fetch(`${base}/v1/${database}/documents/orders/photo-order/dispatchPhotos/photo-1`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { mediaId: { stringValue: 'photo-1' } } }),
  });
  assert.ok(response.ok, await response.text());
  for (const uid of ['admin', 'owner', 'developer', 'claimAdmin']) {
    const photo = doc(dbFor(uid), 'orders', 'photo-order', 'dispatchPhotos', 'photo-1');
    assert.ok((await getDoc(photo)).exists());
    await getDocs(collection(dbFor(uid), 'orders', 'photo-order', 'dispatchPhotos'));
    await denied(updateDoc(photo, { mediaId: 'different' }));
    await denied(deleteDoc(photo));
    await denied(setDoc(doc(dbFor(uid), 'orders', 'photo-order', 'dispatchPhotos', 'new-photo'), { mediaId: 'new-photo' }));
  }
  for (const uid of ['user', 'other']) {
    await denied(getDoc(doc(dbFor(uid), 'orders', 'photo-order', 'dispatchPhotos', 'photo-1')));
    await denied(getDocs(collection(dbFor(uid), 'orders', 'photo-order', 'dispatchPhotos')));
  }
});

test('media registry: even platform admins cannot read, forge or delete storage references from the browser', async () => {
  for (const uid of ['user', 'admin', 'owner', 'developer']) {
    const ref = doc(dbFor(uid), 'mediaFiles', 'media-1');
    await denied(getDoc(ref));
    await denied(setDoc(ref, { fileKey: 'arbitrary-object' }));
    await denied(deleteDoc(ref));
  }
});
