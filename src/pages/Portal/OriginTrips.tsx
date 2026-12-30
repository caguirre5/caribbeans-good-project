import { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleNotch, faLocationDot, faRotate } from '@fortawesome/free-solid-svg-icons';
import useEventOverview from '../../hooks/useEventOverview';
import OriginTripDetails from './OriginTripDetails';
import { EventCoverImage } from '../../components/EventCoverInput';
import { formatParticipationDate, participationAction, participationLabels } from '../../utils/eventParticipation';
import tripLandscape from '../../assets/optimized/homeFarm-960.webp';
import '../../styles/admin-forms.css';

export default function OriginTrips() {
  const { currentUser, overview, loading, error, reload } = useEventOverview();
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming');
  const [selected, setSelected] = useState<{ id: string; intent: 'view' | 'join' } | null>(null);
  const trips = (overview?.events || []).filter(event => event.trip && event.participation.mode === 'registration');
  const upcoming = trips.filter(event => !event.ended).sort((a, b) => (a.startAtMs || 0) - (b.startAtMs || 0));
  const past = trips.filter(event => event.ended && event.trip?.recapPublished).sort((a, b) => (b.startAtMs || 0) - (a.startAtMs || 0));
  const entries = new Map(overview?.mine.map(item => [item.event.id, item.entry]));
  const visible = view === 'upcoming' ? upcoming : past;
  const returning = useRef<string | null>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!selected && !loading && returning.current) {
      returnButton.current?.focus();
      returning.current = null;
    }
  }, [selected, loading]);
  if (selected) return <OriginTripDetails key={currentUser?.uid + selected.id}
    eventId={selected.id} initialIntent={selected.intent} onChanged={reload}
    onBack={() => { returning.current = selected.id; setSelected(null); }} />;
  return <div className="min-w-0 bg-[#f6faf7]">
    <header className="relative isolate flex min-h-60 items-end overflow-hidden bg-[#19462b] sm:min-h-72">
      <img src={tripLandscape} alt="" className="absolute inset-0 -z-20 h-full w-full object-cover object-[center_58%]" width={960} height={640} fetchPriority="high" />
      <div className="absolute inset-0 -z-10 bg-black/40" />
      <div className="mx-auto w-full max-w-6xl px-5 py-7 text-white sm:px-8 sm:py-9">
        <p className="text-sm font-semibold text-[#e1efdf]">Caribbean Goods</p>
        <h1 className="mt-1 text-4xl font-semibold sm:text-5xl" style={{ fontFamily: 'KingsThing' }}>Origin Trips</h1>
        <p className="mt-2 max-w-lg text-sm leading-6 sm:text-base">Meet the people and visit the farms behind the coffees we bring from Guatemala.</p>
      </div>
    </header>
    <section className="admin-form mx-auto max-w-6xl space-y-5 px-5 py-6 sm:px-8" aria-labelledby="trip-index-heading">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-4">
        <div role="group" aria-label="Origin trip views" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={view === 'upcoming'} onClick={() => setView('upcoming')}>Upcoming trips</button>
          <button type="button" aria-pressed={view === 'past'} onClick={() => setView('past')}>Past trips</button>
        </div>
        <button type="button" title="Refresh trips" aria-label="Refresh trips" onClick={reload} disabled={loading}><FontAwesomeIcon icon={faRotate} /></button>
      </div>
      <h2 id="trip-index-heading" className="text-xl font-semibold text-[#19462b]">{view === 'upcoming' ? 'Upcoming departures' : 'Trip retrospectives'}</h2>
      {!currentUser ? <p>Sign in to view trips.</p> : loading ? <p role="status"><FontAwesomeIcon icon={faCircleNotch} spin className="mr-2 motion-reduce:animate-none" />Loading trips...</p> : error ? <p role="alert" className="text-red-700">{error}</p> :
        visible.length === 0 ? <p className="py-5 text-gray-600">{view === 'upcoming' ? 'No upcoming trips have been announced.' : 'No trip retrospectives have been published yet.'}</p> :
          <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">{visible.map(event => {
            const status = entries.get(event.id)?.status;
            const canJoin = view === 'upcoming' && !event.closedReason && (!status || status === 'cancelled');
            return <article key={event.id} className="relative isolate min-w-0 overflow-hidden rounded-lg border border-gray-200 bg-white transition-colors hover:border-[#044421]/40 focus-within:border-[#044421]">
              <EventCoverImage src={event.cover?.url} alt={event.cover?.alt || event.title} fallbackTitle={event.title} className="aspect-video w-full !rounded-none" />
              <div className="space-y-3 p-4">
                <p className="text-xs font-medium text-gray-600">{formatParticipationDate(event)}</p>
                <h3 className="break-words text-lg font-semibold text-[#19462b]">{event.title}</h3>
                {event.location && <p className="break-words text-sm text-gray-600"><FontAwesomeIcon icon={faLocationDot} className="mr-2" />{event.location}</p>}
                {event.description && <p className="line-clamp-3 break-words text-sm leading-6 text-gray-700">{event.description}</p>}
                {view === 'upcoming' && (status || event.closedReason) && <p className="text-sm font-medium text-[#19462b]">{status ? participationLabels[status] : event.closedReason}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button ref={returning.current === event.id ? returnButton : undefined} type="button"
                    className="after:absolute after:inset-0 after:z-10 after:cursor-pointer after:content-['']"
                    onClick={() => setSelected({ id: event.id, intent: 'view' })}>{view === 'past' ? 'View recap' : 'View trip'}</button>
                  {canJoin && <button type="button" className="admin-primary-button relative z-20" onClick={() => setSelected({ id: event.id, intent: 'join' })}>{participationAction(event)}</button>}
                </div>
              </div>
            </article>;
          })}</div>}
    </section>
  </div>;
}
