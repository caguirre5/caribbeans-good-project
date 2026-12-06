import { collection, doc, getFirestore, runTransaction, serverTimestamp } from 'firebase/firestore';

export type ManagedPortalRole = 'owner' | 'admin';
export const portalRolesOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((role): role is string => typeof role === 'string') : [];

export const canManagePortalRole = (roles: string[], role: ManagedPortalRole) =>
  (role === 'owner' || role === 'admin') &&
  (roles.includes('developer') || (role === 'admin' && roles.includes('owner')));

export const nextPortalRoles = (roles: string[], role: ManagedPortalRole, grant: boolean) => {
  const next = new Set(roles);
  if (grant) {
    next.add(role);
    if (role === 'owner') next.add('admin');
  } else {
    next.delete(role);
  }
  return [...next];
};

export const changePortalRole = async ({ actorUid, targetUid, role, grant, expectedRoles }: {
  actorUid: string;
  targetUid: string;
  role: ManagedPortalRole;
  grant: boolean;
  expectedRoles: string[];
}) => {
  if (role !== 'owner' && role !== 'admin') throw new Error('This role cannot be managed here.');
  if (actorUid === targetUid) throw new Error('You cannot change your own access here.');
  const db = getFirestore();
  const actorRef = doc(db, 'users', actorUid);
  const targetRef = doc(db, 'users', targetUid);
  const logRef = doc(collection(db, 'systemLogs'));
  await runTransaction(db, async (transaction) => {
    const actor = await transaction.get(actorRef);
    const target = await transaction.get(targetRef);
    if (!actor.exists() || !target.exists()) throw new Error('The account no longer exists.');
    const actorRoles = portalRolesOf(actor.data().roles);
    const before = portalRolesOf(target.data().roles);
    if (!canManagePortalRole(actorRoles, role)) throw new Error('You no longer have permission to manage this role.');
    if (before.length !== expectedRoles.length || before.some((value) => !expectedRoles.includes(value))) {
      throw new Error('This account changed while you were reviewing it. Close this dialog and try again.');
    }
    if (before.includes('developer') || (role === 'admin' && before.includes('owner'))) {
      throw new Error('This account has protected access.');
    }
    if (grant && target.data().isActive !== true) throw new Error('Activate this account before granting portal access.');
    if (before.includes(role) === grant) throw new Error('This account already has the requested access.');
    const after = nextPortalRoles(before, role, grant);
    transaction.update(targetRef, { roles: after, updatedAt: serverTimestamp() });
    transaction.set(logRef, {
      action: 'users.role.' + (grant ? 'grant' : 'revoke'),
      level: 'info', status: 'success',
      actorUid, actorEmail: actor.data().email || null,
      targetType: 'user', targetId: targetUid, targetLabel: target.data().email || targetUid,
      before: { roles: before }, after: { roles: after },
      context: { role }, error: null, createdAt: serverTimestamp(),
    });
  });
};
