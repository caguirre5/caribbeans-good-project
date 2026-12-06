import React, { useEffect, useMemo, useState } from 'react';
import { collection, getFirestore, onSnapshot } from 'firebase/firestore';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMagnifyingGlass, faSpinner, faUserShield, faXmark } from '@fortawesome/free-solid-svg-icons';
import { useAuth } from '../../../contexts/AuthContext';
import { auditErrorMessage, writeAuditLog } from '../../../utils/auditLog';
import { canManagePortalRole, changePortalRole, ManagedPortalRole, portalRolesOf } from '../../../utils/portalRoles';

type Account = { uid: string; name: string; email: string; roles: string[]; active: boolean };
type Change = { user: Account; grant: boolean };

const PortalRoleManager: React.FC<{ role: ManagedPortalRole }> = ({ role }) => {
  const { currentUser, userRoles, rolesLoading } = useAuth();
  const permitted = canManagePortalRole(userRoles, role);
  const [users, setUsers] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'assigned'>('all');
  const [change, setChange] = useState<Change | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const label = role === 'owner' ? 'Owner' : 'Admin';

  useEffect(() => {
    setUsers([]);
    setChange(null);
    if (!permitted || !currentUser) { setLoading(false); return; }
    setLoading(true);
    setError('');
    return onSnapshot(collection(getFirestore(), 'users'), (snapshot) => {
      setUsers(snapshot.docs.map((entry) => {
        const data = entry.data();
        return {
          uid: entry.id,
          name: [data.firstName, data.lastName].filter(Boolean).join(' ') || data.name || data.email || 'Unnamed user',
          email: data.email || '', roles: portalRolesOf(data.roles), active: data.isActive === true,
        };
      }));
      setLoading(false);
    }, (err) => { setError(auditErrorMessage(err, 'Could not load accounts.')); setLoading(false); });
  }, [currentUser?.uid, permitted, role]);

  useEffect(() => {
    if (!change) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) { setChange(null); setError(''); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener('keydown', onKeyDown); };
  }, [change, saving]);

  const visibleUsers = useMemo(() => {
    const term = search.trim().toLowerCase();
    return users.filter((user) => (filter === 'all' || user.roles.includes(role)) &&
      (!term || (user.name + ' ' + user.email).toLowerCase().includes(term)))
      .sort((a, b) => Number(b.roles.includes(role)) - Number(a.roles.includes(role)) || a.name.localeCompare(b.name));
  }, [users, search, filter, role]);

  const confirm = async () => {
    if (!change || !currentUser || saving) return;
    setSaving(true); setError(''); setMessage('');
    try {
      await changePortalRole({ actorUid: currentUser.uid, targetUid: change.user.uid, role, grant: change.grant, expectedRoles: change.user.roles });
      setMessage(label + ' access ' + (change.grant ? 'granted to ' : 'removed from ') + change.user.email + '.');
      setChange(null);
    } catch (err) {
      const code = (err as { code?: string }).code;
      setError(code === 'permission-denied'
        ? 'Access was denied. Check your permissions and the portal role rules in Firestore.'
        : auditErrorMessage(err, 'Could not update access.'));
      await writeAuditLog({ action: 'users.role.' + (change.grant ? 'grant' : 'revoke'), status: 'failed', level: 'error', actor: { uid: currentUser.uid, email: currentUser.email }, targetType: 'user', targetId: change.user.uid, context: { role }, error: err });
    } finally { setSaving(false); }
  };

  if (rolesLoading) return <p className='p-4 text-sm text-gray-500'>Checking permissions...</p>;
  if (!permitted) return <p className='p-4 text-sm text-gray-600'>You do not have permission to manage these roles.</p>;

  return (
    <div className='min-w-0 rounded-lg border border-gray-200 bg-white'>
      <div className='flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-4'>
        <div>
          <h3 className='text-base font-semibold text-gray-900'>{role === 'owner' ? 'Portal owners' : 'Portal administrators'}</h3>
          <p className='mt-1 text-xs text-gray-500'>{role === 'owner' ? 'Owners manage administrators and have full admin access.' : 'Administrators manage portal operations.'}</p>
        </div>
        <span className='text-xs text-gray-500'>{users.filter((user) => user.roles.includes(role)).length} assigned</span>
      </div>
      <div className='flex flex-col gap-3 p-4 sm:flex-row'>
        <label className='relative min-w-0 flex-1'>
          <span className='sr-only'>Search users</span>
          <FontAwesomeIcon icon={faMagnifyingGlass} className='absolute left-3 top-1/2 -translate-y-1/2 text-gray-400' />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder='Search name or email...' className='h-10 w-full rounded-md border border-gray-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-[#174B3D] focus:ring-2 focus:ring-[#174B3D]/10' />
        </label>
        <div role='group' aria-label='Account filter' className='flex h-10 shrink-0 rounded-md border border-gray-200 bg-gray-50 p-1 text-xs font-semibold'>
          <button type='button' aria-pressed={filter === 'all'} onClick={() => setFilter('all')} className={'rounded px-3 ' + (filter === 'all' ? 'bg-[#174B3D] text-white' : 'text-gray-600')}>All users</button>
          <button type='button' aria-pressed={filter === 'assigned'} onClick={() => setFilter('assigned')} className={'rounded px-3 ' + (filter === 'assigned' ? 'bg-[#174B3D] text-white' : 'text-gray-600')}>Assigned</button>
        </div>
      </div>
      <div aria-live='polite'>
        {message && <p role='status' className='mx-4 mb-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800'>{message}</p>}
        {error && !change && <p role='alert' className='mx-4 mb-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700'>{error}</p>}
      </div>
      {loading ? <p className='p-4 text-sm text-gray-500'><FontAwesomeIcon icon={faSpinner} spin className='mr-2' />Loading users...</p> : visibleUsers.length === 0 ? <p className='p-4 text-sm text-gray-500'>No users match this view.</p> : (
        <ul className='divide-y divide-gray-100'>
          {visibleUsers.map((user) => {
            const assigned = user.roles.includes(role);
            const protectedAccount = user.uid === currentUser?.uid || user.roles.includes('developer') || (role === 'admin' && user.roles.includes('owner'));
            const disabled = protectedAccount || (!assigned && !user.active);
            const reason = user.uid === currentUser?.uid ? 'Your account' : user.roles.includes('developer') ? 'Developer access is protected' : role === 'admin' && user.roles.includes('owner') ? 'Admin access is included with Owner' : !assigned && !user.active ? 'Account must be active' : '';
            return (
              <li key={user.uid} className='flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between'>
                <div className='min-w-0'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <p className='text-sm font-semibold text-gray-900'>{user.name}</p>
                    {user.roles.filter((value) => ['owner', 'admin', 'developer'].includes(value)).map((value) => <span key={value} className='rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-gray-600'>{value}</span>)}
                  </div>
                  <p className='break-all text-xs text-gray-500'>{user.email}</p>
                </div>
                <div className='flex shrink-0 items-center gap-3'>
                  {reason && <span className='text-xs text-gray-500'>{reason}</span>}
                  <button type='button' disabled={disabled} title={reason || (assigned ? 'Remove ' : 'Grant ') + label + ' access'} onClick={() => { setError(''); setMessage(''); setChange({ user, grant: !assigned }); }} className={'inline-flex h-9 items-center justify-center gap-2 rounded-md border px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 ' + (assigned ? 'border-red-200 bg-white text-red-700 hover:bg-red-50' : 'border-[#174B3D] bg-[#174B3D] text-white hover:bg-[#0f3a2d]')}>
                    <FontAwesomeIcon icon={assigned ? faXmark : faUserShield} />{assigned ? 'Remove ' + label : 'Make ' + label}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {change && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4'>
          <section role='dialog' aria-modal='true' aria-labelledby='portal-role-title' className='w-full max-w-md rounded-lg bg-white shadow-xl'>
            <div className='flex items-center justify-between border-b border-gray-100 p-4'>
              <h3 id='portal-role-title' className='text-base font-semibold text-gray-900'>{change.grant ? 'Grant ' : 'Remove '}{label} access</h3>
              <button type='button' aria-label='Close confirmation' disabled={saving} onClick={() => { setChange(null); setError(''); }} className='h-8 w-8 rounded-md text-gray-500 hover:bg-gray-100'><FontAwesomeIcon icon={faXmark} /></button>
            </div>
            <div className='space-y-3 p-4 text-sm'>
              <div><p className='font-semibold text-gray-900'>{change.user.name}</p><p className='break-all text-gray-500'>{change.user.email}</p></div>
              <p className='text-gray-600'>{role === 'owner' ? change.grant ? 'This user will have full admin access and can appoint or remove administrators.' : 'This user will lose permission to manage administrators. Their Admin access will remain.' : change.grant ? 'This user will gain access to the admin panel and portal management tools.' : 'This user will lose Admin access. Their other roles will remain.'}</p>
              {error && <p role='alert' className='rounded-md border border-red-200 bg-red-50 p-3 text-red-700'>{error}</p>}
            </div>
            <div className='flex justify-end gap-2 border-t border-gray-100 p-4'>
              <button type='button' autoFocus disabled={saving} onClick={() => { setChange(null); setError(''); }} className='h-9 rounded-md border border-gray-200 px-3 text-xs font-semibold text-gray-600'>Cancel</button>
              <button type='button' disabled={saving} onClick={confirm} className='inline-flex h-9 items-center gap-2 rounded-md bg-[#174B3D] px-3 text-xs font-semibold text-white disabled:opacity-60'>{saving && <FontAwesomeIcon icon={faSpinner} spin />}{saving ? 'Saving...' : 'Confirm'}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default PortalRoleManager;
