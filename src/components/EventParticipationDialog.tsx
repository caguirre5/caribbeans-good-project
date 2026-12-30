import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleNotch, faCheck } from '@fortawesome/free-solid-svg-icons';
import useEventParticipationFlow, { participationOutcome } from '../hooks/useEventParticipationFlow';
import EventModal from './EventModal';
import EventMutationFeedback from './EventMutationFeedback';
import EventDetailMedia from './EventDetailMedia';
import { EventCoverImage } from './EventCoverInput';
import { eventEmailNotice, formatParticipationDate, participationAction, participationLabels } from '../utils/eventParticipation';

export default function EventParticipationDialog({ eventId, initialIntent, onClose, onChanged }: {
  eventId: string; initialIntent: 'join' | 'view'; onClose: () => void; onChanged: () => void;
}) {
  const { currentUser, event, entry, active, intent, setIntent, loading, error, notes, setNotes, mutation,
    result, saved, confirm, refreshDetails, withdrawLabel } = useEventParticipationFlow(eventId, initialIntent, onChanged);
  return <EventModal title={result ? 'Participation saved' : intent === 'withdraw' ? withdrawLabel : event?.trip ? 'Origin trip details' : 'Event details'} wide={intent === 'view'} busy={mutation.busy} onClose={onClose}>
    {loading || mutation.busy ? <div role="status" className="flex min-h-40 flex-col items-center justify-center gap-4"><FontAwesomeIcon icon={faCircleNotch} spin className="text-2xl motion-reduce:animate-none" /><p>{loading ? 'Loading event...' : 'Saving participation...'}</p></div> :
      result ? <div role="status" className="space-y-4 py-4"><FontAwesomeIcon icon={faCheck} className="text-2xl text-[#044421]" />
        <h3 className="text-base font-semibold">{result.participantStatus ? participationLabels[result.participantStatus] : 'Participation saved'}</h3>
        <p>{participationOutcome(result)}</p>
        <p className="text-xs text-gray-500">{eventEmailNotice(result)}</p><button type="button" className="admin-primary-button" onClick={onClose}>Done</button>
      </div> : <>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        {event && <>
          <EventCoverImage src={event.cover?.url} alt={event.cover?.alt || event.title} fallbackTitle={event.title} className="aspect-video max-h-96 w-full" />
          <div className="space-y-2"><h3 className="break-words text-base font-semibold">{event.title}</h3><p className="text-sm text-gray-600">{formatParticipationDate(event)}</p>
            {event.location && <p className="break-words text-sm text-gray-600">{event.location}</p>}{event.description && <p className="whitespace-pre-wrap break-words text-sm leading-6">{event.description}</p>}</div>
          {intent === 'view' && event.trip?.recap && <section className="border-t border-gray-200 pt-4"><h4 className="mb-2 text-sm font-semibold">Trip recap</h4><p className="whitespace-pre-wrap break-words text-sm leading-6">{event.trip.recap}</p></section>}
          {intent === 'view' && event.trip?.itinerary && <section className="border-t border-gray-200 pt-4"><h4 className="mb-2 text-sm font-semibold">Itinerary</h4><p className="whitespace-pre-wrap break-words text-sm leading-6">{event.trip.itinerary}</p></section>}
          {intent === 'view' && <EventDetailMedia event={event} />}
          {event.status === 'cancelled' ? <p role="status" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">This event has been cancelled. Previous place confirmations are no longer valid.</p> : <>
            {entry && <p className="text-sm font-semibold">{participationLabels[entry.status]}</p>}
            {entry?.reason && <p className="whitespace-pre-wrap break-words text-sm">Team note: {entry.reason}</p>}
            {intent === 'withdraw' ? <p className="text-sm">{entry?.status === 'confirmed' ? 'Cancel your confirmed place? It will become available to another roaster.' : 'Withdraw your participation in this event?'}</p> :
              intent === 'join' && !active ? <>
                {event.closedReason && <p role="status" className="text-amber-800">{event.closedReason}</p>}
                {event.participation.mode === 'registration' && event.remaining != null && <p className="text-sm">{event.remaining} places currently available</p>}
                <p className="text-sm text-gray-600">{event.participation.mode === 'interest' ? 'Expressing interest does not reserve a place.' : event.participation.approval === 'manual' ? 'Your request needs approval. A pending request does not reserve a place.' : 'Your registration reserves one place for your account.'}</p>
                <p className="break-all text-xs text-gray-500">{currentUser?.displayName || ''} / {currentUser?.email}</p>
                <label>Message to the team (optional)<textarea maxLength={1000} value={notes} disabled={mutation.uncertain} onChange={change => setNotes(change.target.value)} /></label>
              </> : null}
          </>}
        </>}
        <EventMutationFeedback mutation={mutation} onResolved={saved} />
        <footer className="flex flex-wrap justify-end gap-2 border-t border-gray-200 pt-4">
          <button type="button" onClick={refreshDetails} disabled={mutation.uncertain}>Refresh details</button>
          {!mutation.uncertain && event?.status === 'published' && <>
            {intent === 'withdraw' ? <><button type="button" onClick={() => setIntent('view')}>Back</button><button type="button" className="admin-danger-button" onClick={() => void confirm()}>Confirm cancellation</button></> :
              active && !event.past ? <button type="button" onClick={() => setIntent('withdraw')}>{withdrawLabel}</button> :
                !event.closedReason && entry?.status !== 'declined' && event.participation.mode !== 'none' ? <button type="button" className="admin-primary-button" onClick={() => { if (intent === 'view') setIntent('join'); else void confirm(); }}>
                  {intent === 'view' ? participationAction(event) : event.participation.mode === 'interest' ? 'Confirm interest' : event.participation.approval === 'manual' ? 'Confirm request' : 'Confirm registration'}</button> : null}
          </>}
        </footer>
      </>}
  </EventModal>;
}
