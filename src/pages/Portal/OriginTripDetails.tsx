import { useEffect, useRef } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faCalendarDays, faCircleNotch, faLocationDot, faRotate } from '@fortawesome/free-solid-svg-icons';
import EventDetailMedia from '../../components/EventDetailMedia';
import EventMutationFeedback from '../../components/EventMutationFeedback';
import useEventParticipationFlow, { participationOutcome } from '../../hooks/useEventParticipationFlow';
import { eventEmailNotice, formatParticipationDate, participationAction, participationLabels } from '../../utils/eventParticipation';
import landscape from '../../assets/optimized/homeFarm-960.webp';

export default function OriginTripDetails({ eventId, initialIntent, onChanged, onBack }: {
  eventId: string; initialIntent: 'join' | 'view'; onChanged: () => void; onBack: () => void;
}) {
  const { currentUser, event, entry, active, intent, setIntent, loading, error, notes, setNotes, mutation,
    result, saved, confirm, refreshDetails, dismissResult, withdrawLabel } = useEventParticipationFlow(eventId, initialIntent, onChanged);
  const back = useRef<HTMLButtonElement>(null);
  const registration = useRef<HTMLElement>(null);
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    back.current?.scrollIntoView({ block: 'start' });
  }, []);
  useEffect(() => {
    if (event && (intent !== 'view' || result)) {
      registration.current?.focus({ preventScroll: true });
      registration.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [event, intent, result]);

  const manual = event?.participation.approval === 'manual';
  const cancelled = event?.status === 'cancelled';
  const canJoin = event?.status === 'published' && !event.ended && !event.closedReason && !active && entry?.status !== 'declined';
  const recap = event?.ended && event.trip?.recapPublished ? event.trip.recap : '';
  return <div className="min-w-0 bg-[#f6faf7] [overflow-wrap:anywhere]">
    <nav className="admin-form mx-auto flex max-w-6xl items-center justify-between gap-2 px-5 py-4 sm:px-8">
      <button ref={back} className="scroll-mt-28" type="button" onClick={onBack} disabled={mutation.busy}>
        <FontAwesomeIcon icon={faArrowLeft} />Back to Origin Trips
      </button>
      <button type="button" title="Refresh trip" aria-label="Refresh trip" disabled={loading || mutation.busy || mutation.uncertain || !!result}
        onClick={refreshDetails}><FontAwesomeIcon icon={faRotate} /></button>
    </nav>
    {loading ? <p role="status" className="py-20 text-center text-sm"><FontAwesomeIcon icon={faCircleNotch} spin className="mr-2" />Loading trip...</p> :
      !event?.trip || event.participation.mode !== 'registration' || (event.ended && !event.trip.recapPublished) ?
        <p role="alert" className="mx-auto max-w-6xl px-5 py-8 text-sm text-red-700">{error || 'This trip is no longer available.'}</p> :
      <>
        <header className="relative isolate flex min-h-72 items-end overflow-hidden bg-[#19462b] sm:min-h-96">
          <img src={event.cover?.url || landscape} alt={event.cover?.alt || ''} fetchPriority="high"
            onError={e => { if (e.currentTarget.getAttribute('src') !== landscape) e.currentTarget.src = landscape; }}
            className="absolute inset-0 -z-20 h-full w-full object-cover" />
          <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />
          <div className="mx-auto w-full max-w-6xl px-5 py-8 text-white sm:px-8 sm:py-10">
            <p className="mb-2 text-sm font-semibold text-[#e1efdf]">{event.ended ? 'Trip retrospective' : 'Origin Trips'}</p>
            <h1 className="max-w-3xl text-3xl font-semibold leading-tight sm:text-5xl" style={{ fontFamily: 'KingsThing' }}>{event.title}</h1>
            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <span><FontAwesomeIcon icon={faCalendarDays} className="mr-2" />{formatParticipationDate(event)}</span>
              {event.location && <span><FontAwesomeIcon icon={faLocationDot} className="mr-2" />{event.location}</span>}
            </div>
          </div>
        </header>
        <div className="mx-auto grid max-w-6xl items-start gap-7 px-5 py-7 sm:px-8 lg:grid-cols-[minmax(0,1fr)_19rem] lg:gap-12 lg:py-10">
          <aside ref={registration} tabIndex={-1} aria-label="Trip registration"
            className="admin-form space-y-3 rounded-lg border border-gray-200 border-t-4 border-t-[#044421] bg-white p-5 text-sm shadow-sm outline-none lg:col-start-2 lg:row-start-1">
            <h2 className="text-base font-semibold text-[#19462b]">{event.ended ? 'Trip status' : 'Registration'}</h2>
            {mutation.busy ? <p role="status" className="text-sm"><FontAwesomeIcon icon={faCircleNotch} spin className="mr-2" />Saving...</p> :
              result ? <div role="status" className="space-y-3">
                <h3 className="text-sm font-semibold">{result.participantStatus ? participationLabels[result.participantStatus] : 'Participation saved'}</h3>
                <p className="text-sm">{participationOutcome(result)}</p>
                <p className="text-xs text-gray-600">{eventEmailNotice(result)}</p>
                <button type="button" onClick={dismissResult}>Done</button>
              </div> : cancelled ? <p className="text-sm text-red-700">This trip has been cancelled.</p> : <>
                {entry && <p className="text-sm font-semibold">{participationLabels[entry.status]}</p>}
                {entry?.reason && <p className="whitespace-pre-wrap text-sm">Team note: {entry.reason}</p>}
                {event.ended ? <p className="text-sm">This trip has ended.</p> :
                  active ? !event.past && event.status === 'published' && (intent === 'withdraw' ? <>
                    <p className="text-sm">{entry?.status === 'confirmed' ? 'Cancel your confirmed place? It will become available to another roaster.' : 'Withdraw your request for this trip?'}</p>
                    {!mutation.uncertain && <button type="button" className="admin-danger-button" onClick={() => void confirm()}>Confirm cancellation</button>}
                  </> : <button type="button" onClick={() => setIntent('withdraw')}>{withdrawLabel}</button>) :
                  canJoin ? <>
                    {event.remaining != null && <p className="text-sm font-medium">{event.remaining} {event.remaining === 1 ? 'place' : 'places'} available</p>}
                    <p className="text-sm leading-6 text-gray-600">{manual ? 'Your place is reserved only once the team approves your request.' : 'Registration reserves one place for your account.'}</p>
                    {intent === 'join' && <>
                      <p className="text-xs text-gray-600">{currentUser?.email}</p>
                      <label>Message to the team (optional)<textarea maxLength={1000} value={notes} disabled={mutation.uncertain} onChange={e => setNotes(e.target.value)} /></label>
                    </>}
                    {!mutation.uncertain && <button type="button" className="admin-primary-button w-full" onClick={() => intent === 'join' ? void confirm() : setIntent('join')}>
                      {intent !== 'join' ? participationAction(event) : manual ? 'Confirm request' : 'Confirm registration'}
                    </button>}
                  </> : event.closedReason && <p className="text-sm">{event.closedReason}</p>}
                {!mutation.uncertain && (intent === 'withdraw' || (intent === 'join' && canJoin)) &&
                  <button type="button" onClick={() => { mutation.clearError(); setIntent('view'); }}>Back</button>}
                <EventMutationFeedback mutation={mutation} onResolved={saved} />
              </>}
          </aside>
          <div className="min-w-0 space-y-7 lg:col-start-1 lg:row-start-1">
            {[[ 'Trip recap', recap ], [ 'About the trip', event.description ], [ 'Itinerary', event.trip.itinerary ]].map(([title, body]) =>
              body && <section key={title} className="border-t border-gray-200 pt-6 first:border-0 first:pt-0">
                <h2 className="mb-3 text-xl font-semibold text-[#19462b]">{title}</h2>
                <p className="whitespace-pre-wrap text-sm leading-7 text-gray-700 sm:text-base sm:leading-7">{body}</p>
              </section>)}
            <div className="admin-form space-y-7"><EventDetailMedia event={event} inline /></div>
          </div>
        </div>
      </>}
  </div>;
}
