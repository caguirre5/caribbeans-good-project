import { useEffect, useId, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faRotate, faUserPlus } from '@fortawesome/free-solid-svg-icons';
import { useAuth } from '../contexts/AuthContext';
import { eventParticipationRequest, MAX_EVENT_INVITEES, type EventAudience } from '../utils/eventParticipation';

type Account = { uid: string; name: string; email: string };

function Invitees({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const { currentUser } = useAuth();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [search, setSearch] = useState('');
  const [invitedOnly, setInvitedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const invitedFilter = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true); setError(''); setAccounts([]);
    const load = async () => {
      try {
        if (!currentUser) throw new Error('Please sign in again.');
        const result = await eventParticipationRequest<{ accounts: Account[] }>(await currentUser.getIdToken(), 'inviteDirectory', {}, controller.signal);
        if (!cancelled) setAccounts(result.accounts.sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email)));
      } catch (failure) { if (!cancelled) setError(failure instanceof Error ? failure.message : 'Could not load portal accounts.'); }
      finally { if (!cancelled) setLoading(false); }
    };
    void load();
    return () => { cancelled = true; controller.abort(); };
  }, [currentUser, refresh]);

  const selected = new Set(ids);
  const available = new Set(accounts.map(account => account.uid));
  const directory = accounts.concat(ids.filter(uid => !available.has(uid)).map(uid => ({ uid, name: 'Unavailable account', email: '' })));
  const term = search.trim().toLowerCase();
  const matches = directory.filter(account => (!invitedOnly || selected.has(account.uid)) && `${account.name} ${account.email}`.toLowerCase().includes(term));
  const displayed = matches.slice(0, 50);
  const limitReached = ids.length >= MAX_EVENT_INVITEES;
  const self = accounts.find(account => account.uid === currentUser?.uid);
  const toggle = (uid: string) => {
    if (selected.has(uid)) {
      onChange(ids.filter(id => id !== uid));
      if (invitedOnly || !available.has(uid)) invitedFilter.current?.focus();
    }
    else if (available.has(uid) && !limitReached) onChange([...ids, uid]);
  };
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-semibold text-gray-700" role="status">{ids.length} invited / {MAX_EVENT_INVITEES} max</span>
      {self && !selected.has(self.uid) && <button type="button" onClick={() => toggle(self.uid)} disabled={limitReached}><FontAwesomeIcon icon={faUserPlus} />Invite myself</button>}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <label className="min-w-0 flex-1 basis-48">Search accounts<input type="search" placeholder="Name or email" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label className="!flex items-center gap-2 sm:mt-5"><input ref={invitedFilter} type="checkbox" checked={invitedOnly} onChange={event => setInvitedOnly(event.target.checked)} />Show invited only</label>
    </div>
    {loading && <p role="status" className="text-xs text-gray-500">Loading accounts...</p>}
    {error && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="break-words text-xs text-red-700">{error}</p><button type="button" onClick={() => setRefresh(value => value + 1)}><FontAwesomeIcon icon={faRotate} />Retry</button></div>}
    {!loading && displayed.length > 0 && <ul aria-label="Portal accounts" className="max-h-56 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white">
      {displayed.map(account => <li key={account.uid}>
        <label className="!flex min-h-10 items-center gap-3 px-3 py-2">
          <input type="checkbox" checked={selected.has(account.uid)} disabled={!selected.has(account.uid) && limitReached} onChange={() => toggle(account.uid)} />
          <span className="min-w-0 break-words">{account.name}{account.uid === self?.uid && ' (you)'}{account.email && <span className="block font-normal text-gray-500">{account.email}</span>}</span>
        </label>
      </li>)}
    </ul>}
    {!loading && !error && !displayed.length && <p className="text-xs text-gray-500">{invitedOnly && !ids.length ? 'No accounts invited.' : 'No matching accounts.'}</p>}
    {matches.length > displayed.length && <p className="text-xs text-gray-500">Showing {displayed.length} of {matches.length} accounts.</p>}
  </div>;
}

export default function EventAudienceFields({ audience, onChange }: { audience: EventAudience; onChange: (audience: EventAudience) => void }) {
  const id = useId();
  return <div className="mt-4 space-y-3 border-t border-gray-200 pt-4">
    <div className="space-y-1">
      <label htmlFor={id}>Visibility</label>
      <select id={id} value={audience.mode} onChange={event => onChange(event.target.value === 'invited' ? { mode: 'invited', userIds: [] } : { mode: 'all' })}>
        <option value="all">All active portal accounts</option>
        <option value="invited">Invited people only</option>
      </select>
    </div>
    {audience.mode === 'invited' && <Invitees ids={audience.userIds} onChange={userIds => onChange({ mode: 'invited', userIds })} />}
  </div>;
}
