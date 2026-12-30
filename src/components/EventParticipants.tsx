import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faXmark, faRotate, faCircleNotch, faChevronLeft, faChevronRight, faPause } from '@fortawesome/free-solid-svg-icons';
import { useAuth } from '../contexts/AuthContext';
import useEventMutation from '../hooks/useEventMutation';
import EventModal from './EventModal';
import EventMutationFeedback from './EventMutationFeedback';
import { eventParticipationRequest, eventEmailNotice, participationLabels,
  type EventParticipant, type ParticipationEvent, type EventOperation } from '../utils/eventParticipation';

export default function EventParticipants({ eventId, onClose, onChanged }: { eventId: string; onClose: () => void; onChanged: () => void }) {
  const { currentUser } = useAuth();
  const mutation = useEventMutation();
  const [event, setEvent] = useState<ParticipationEvent | null>(null);
  const [participants, setParticipants] = useState<EventParticipant[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [operations, setOperations] = useState<EventOperation[]>([]);
  const [tab, setTab] = useState<'participants' | 'emails'>('participants');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [emailLimit, setEmailLimit] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [decision, setDecision] = useState<{ participant: EventParticipant; status: 'confirmed' | 'declined' | 'cancelled' } | null>(null);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setLoadError('');
    const load = async () => {
      try {
        if (!currentUser) throw new Error('Please sign in.');
        const token = await currentUser.getIdToken();
        const [data, mail] = await Promise.all([
          eventParticipationRequest<{ event: ParticipationEvent; counts: Record<string, number>; participants: EventParticipant[] }>(token, 'participants', { eventId }),
          eventParticipationRequest<{ operations: EventOperation[] }>(token, 'operations', { eventId }),
        ]);
        if (!cancelled) { setEvent(data.event); setParticipants(data.participants); setCounts(data.counts); setOperations(mail.operations); }
      } catch (failure) { if (!cancelled) setLoadError(failure instanceof Error ? failure.message : 'Could not load participants.'); }
      finally { if (!cancelled) setLoading(false); }
    };
    void load(); return () => { cancelled = true; };
  }, [eventId, currentUser, refresh]);
  useEffect(() => { setPage(1); }, [search, filter]);
  const saved = (operation: EventOperation) => { setDecision(null); setReason(''); setNotice(eventEmailNotice(operation)); setRefresh(value => value + 1); onChanged(); };
  const decide = async () => {
    if (!decision) return;
    const operation = await mutation.perform('review', { eventId, uid: decision.participant.uid, decision: decision.status, reason,
      expectedEntryRevision: decision.participant.revision });
    if (operation) saved(operation);
  };
  const begin = (participant: EventParticipant, status: 'confirmed' | 'declined' | 'cancelled') => { setDecision({ participant, status }); setReason(''); mutation.clearError(); setNotice(''); };
  const processEmails = async (operationId: string, review = false) => {
    if (controller.current || !currentUser) return;
    const abort = new AbortController(); controller.current = abort; setSending(operationId); setError('');
    try {
      const token = await currentUser.getIdToken();
      if (review) await eventParticipationRequest(token, 'reviewUnknown', { operationId, confirmed: true }, abort.signal);
      else {
        let result: EventOperation;
        do {
          result = await eventParticipationRequest<EventOperation>(token, 'process', { operationId }, abort.signal);
          setOperations(previous => previous.map(operation => operation.operationId === result.operationId ? result : operation));
        } while (result.notifications.pending && !result.notifications.sending && !abort.signal.aborted);
        setNotice(eventEmailNotice(result));
      }
    } catch (failure) { setError(abort.signal.aborted ? 'Processing paused. Refresh email updates before continuing; an in-flight batch may still be running.' : failure instanceof Error ? failure.message : 'Email results could not be confirmed.'); }
    finally { controller.current = null; setSending(null); setReviewing(null); setRefresh(value => value + 1); }
  };
  const filtered = participants.filter(participant => (filter === 'all' || participant.status === filter) &&
    `${participant.name} ${participant.email} ${participant.company}`.toLowerCase().includes(search.trim().toLowerCase())).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const pages = Math.max(1, Math.ceil(filtered.length / 10)), currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * 10, currentPage * 10);
  const emails = operations.filter(operation => operation.notifications.total > 0);
  const actions = (participant: EventParticipant) => <div className="flex shrink-0 gap-2">
    {event?.status === 'published' && !event.past && participant.status === 'pending' && <button type="button" title="Approve registration" aria-label={`Approve ${participant.name}`} onClick={() => begin(participant, 'confirmed')}><FontAwesomeIcon icon={faCheck} /></button>}
    {event?.status !== 'cancelled' && ['interested', 'pending', 'confirmed'].includes(participant.status) && <button type="button" title={participant.status === 'confirmed' ? 'Cancel registration' : 'Decline request'} aria-label={`Decline or cancel ${participant.name}`} onClick={() => begin(participant, participant.status === 'confirmed' ? 'cancelled' : 'declined')}><FontAwesomeIcon icon={faXmark} /></button>}
  </div>;
  return <EventModal title={decision ? 'Review participation' : 'Event participants'} wide busy={mutation.busy || !!sending} onClose={onClose}>
    {event && <div><h3 className="break-words text-base font-semibold">{event.title}</h3><p className="mt-1 text-xs text-gray-500">{counts.confirmed || 0} confirmed / {counts.pending || 0} pending / {counts.interested || 0} interested{event.participation.capacity != null ? ` / ${event.participation.capacity} ${event.participation.capacity === 1 ? 'place' : 'places'}` : ''}</p>
      {event.status === 'cancelled' && <p className="mt-2 text-sm text-red-700">Event cancelled. Counts below are historical; no confirmed places remain valid.</p>}</div>}
    {notice && <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {loadError && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{loadError}</p>}
    <EventMutationFeedback mutation={mutation} onResolved={saved} />
    {mutation.busy || loading ? <p role="status" className="py-10 text-center"><FontAwesomeIcon icon={faCircleNotch} spin className="mr-2 motion-reduce:animate-none" />{mutation.busy ? 'Saving decision...' : 'Loading participants...'}</p> :
      decision ? <section className="space-y-4"><div><p className="font-semibold">{decision.participant.name}</p><p className="break-all text-sm text-gray-600">{decision.participant.email}</p>
        <p className="mt-2 text-sm">Current status: {participationLabels[decision.participant.status]}</p>
        {decision.participant.notes && <p className="mt-2 whitespace-pre-wrap break-words text-sm">Customer message: {decision.participant.notes}</p>}</div>
        <p>{decision.status === 'confirmed' ? 'Confirm one place for this customer? The available capacity will be checked again.' : decision.status === 'declined' ? 'Decline this participation request?' : 'Cancel this customer\'s confirmed registration and release the place?'}</p>
        <label>Team note (optional, included in the email)<textarea value={reason} maxLength={1000} disabled={mutation.uncertain} onChange={change => setReason(change.target.value)} /></label>
        <footer className="flex flex-wrap justify-end gap-2"><button type="button" disabled={mutation.uncertain} onClick={() => setDecision(null)}>Back</button>
          <button type="button" disabled={mutation.uncertain} className={decision.status === 'confirmed' ? 'admin-primary-button' : 'admin-danger-button'} onClick={() => void decide()}>Confirm decision</button></footer>
      </section> : <>
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex flex-wrap gap-2" role="group" aria-label="Participant views">
          <button type="button" aria-pressed={tab === 'participants'} onClick={() => setTab('participants')}>Participants</button><button type="button" aria-pressed={tab === 'emails'} onClick={() => setTab('emails')}>Email updates</button></div>
          <button type="button" aria-label="Refresh participants" title="Refresh" disabled={!!sending} onClick={() => setRefresh(value => value + 1)}><FontAwesomeIcon icon={faRotate} /></button></div>
        {tab === 'participants' ? <>
          <div className="grid gap-3 sm:grid-cols-2"><label>Search participants<input type="search" value={search} onChange={change => setSearch(change.target.value)} placeholder="Name, email or company" /></label>
            <label>Status<select value={filter} onChange={change => setFilter(change.target.value)}><option value="all">All statuses</option>{Object.entries(participationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
          <div className="hidden max-w-full overflow-x-auto sm:block"><table className="w-full min-w-[550px] text-left text-sm"><thead className="border-b text-xs text-gray-500"><tr><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Status / message</th><th className="py-2">Actions</th></tr></thead>
            <tbody>{visible.map(participant => <tr key={participant.uid} className="border-b border-gray-100 align-top"><td className="max-w-64 py-3 pr-3"><p className="break-words font-medium">{participant.name}</p><p className="break-all text-xs text-gray-500">{participant.email}</p>{participant.company && <p className="text-xs text-gray-500">{participant.company}</p>}</td>
              <td className="max-w-72 py-3 pr-3"><p>{participationLabels[participant.status]}</p>{participant.notes && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-600">{participant.notes}</p>}{participant.reason && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-600">Team: {participant.reason}</p>}</td>
              <td className="py-3">{actions(participant)}</td></tr>)}</tbody></table>
            {!filtered.length && <p className="py-8 text-center text-sm text-gray-500">{participants.length ? 'No participants match these filters.' : 'No participation yet.'}</p>}</div>
          <ul className="divide-y divide-gray-200 sm:hidden">{visible.map(participant => <li key={participant.uid} className="space-y-2 py-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="break-words text-sm font-semibold">{participant.name}</p><p className="break-all text-xs text-gray-500">{participant.email}</p>{participant.company && <p className="break-words text-xs text-gray-500">{participant.company}</p>}</div>{actions(participant)}</div>
            <p className="text-sm">{participationLabels[participant.status]}</p>{participant.notes && <p className="whitespace-pre-wrap break-words text-xs text-gray-600">{participant.notes}</p>}{participant.reason && <p className="whitespace-pre-wrap break-words text-xs text-gray-600">Team: {participant.reason}</p>}</li>)}</ul>
          {!filtered.length && <p className="py-5 text-sm text-gray-500 sm:hidden">{participants.length ? 'No participants match these filters.' : 'No participation yet.'}</p>}
          {filtered.length > 10 && <footer className="flex items-center justify-end gap-3"><button type="button" disabled={currentPage === 1} aria-label="Previous participants" title="Previous page" onClick={() => setPage(currentPage - 1)}><FontAwesomeIcon icon={faChevronLeft} /></button><span className="text-xs">{currentPage} / {pages}</span><button type="button" disabled={currentPage === pages} aria-label="Next participants" title="Next page" onClick={() => setPage(currentPage + 1)}><FontAwesomeIcon icon={faChevronRight} /></button></footer>}
        </> : <div className="space-y-4">{!emails.length && <p className="py-6 text-sm text-gray-500">No participation emails yet.</p>}
          {emails.slice(0, emailLimit).map(operation => <section key={operation.operationId} className="space-y-2 border-b border-gray-200 pb-4">
            <h4 className="text-sm font-semibold">{operation.kind.replace(/_/g, ' ')} / {new Date(operation.createdAtMs).toLocaleString('en-GB')}</h4>
            <p className="text-xs text-gray-500">{operation.notifications.sent} accepted / {operation.notifications.pending} pending / {operation.notifications.sending} in progress / {operation.notifications.failed} rejected / {operation.notifications.unknown} unconfirmed / {operation.notifications.skipped} superseded</p>
            {sending === operation.operationId ? <button type="button" onClick={() => controller.current?.abort()}><FontAwesomeIcon icon={faPause} />Pause email processing</button> : <div className="flex flex-wrap gap-2">
              {operation.notifications.pending > 0 && !operation.notifications.sending && <button type="button" disabled={!!sending} onClick={() => void processEmails(operation.operationId)}>Continue pending emails</button>}
              {!!operation.notifications.sending && <button type="button" disabled={!!sending} onClick={() => setReviewing(operation.operationId)}>Review unconfirmed batch</button>}
            </div>}
            {reviewing === operation.operationId && <div className="space-y-2"><p className="text-sm text-amber-800">If processing stopped more than two minutes ago, mark in-flight results as unconfirmed. These emails will not be resent.</p><div className="flex gap-2"><button type="button" onClick={() => setReviewing(null)}>Back</button><button type="button" disabled={!!sending} onClick={() => void processEmails(operation.operationId, true)}>Mark as unconfirmed</button></div></div>}
          </section>)}
          {emails.length > emailLimit && <button type="button" onClick={() => setEmailLimit(value => value + 10)}>Show older email updates</button>}
        </div>}
      </>}
  </EventModal>;
}
