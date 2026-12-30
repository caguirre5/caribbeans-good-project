import { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCalendarDays, faRotate, faCircleNotch, faChevronDown, faChevronUp } from '@fortawesome/free-solid-svg-icons';
import useEventOverview from '../hooks/useEventOverview';
import { formatParticipationDate, participationAction, participationLabels, type ParticipationEvent } from '../utils/eventParticipation';
import EventParticipationDialog from './EventParticipationDialog';
import { EventCoverImage } from './EventCoverInput';
import '../styles/admin-forms.css';

type Props = { limit?: number; title?: string; subtitle?: string };
export default function EventsPanel({ limit = 5, title = 'Events & notes', subtitle = 'Seasonal updates & reminders.' }: Props) {
  const { currentUser, overview, loading, error, reload } = useEventOverview();
  const [tab, setTab] = useState<'upcoming' | 'mine'>('upcoming');
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<{ id: string; intent: 'view' | 'join' } | null>(null);
  const mine = overview?.mine || [];
  const upcoming = (overview?.events || []).filter(event => !event.ended && (!event.trip || event.trip.showInEvents)).sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || (a.startAtMs || 0) - (b.startAtMs || 0));
  const myEvents = [...mine].sort((a, b) => (b.entry.updatedAtMs || 0) - (a.entry.updatedAtMs || 0)).map(item => item.event);
  const events = tab === 'upcoming' ? upcoming : myEvents;
  const visible = expanded ? events : events.slice(0, limit);
  const open = (event: ParticipationEvent, intent: 'view' | 'join') => setSelected({ id: event.id, intent });
  return <section className="overflow-hidden rounded-xl border border-[#044421]/10 bg-white shadow-sm">
    <header className="flex items-start justify-between gap-3 border-b border-gray-200 px-4 py-3">
      <div className="flex min-w-0 items-start gap-2"><FontAwesomeIcon icon={faCalendarDays} className="mt-1 text-[#044421]" />
        <div><h2 className="text-sm font-semibold">{title}</h2><p className="mt-1 text-xs text-gray-500">{subtitle}</p></div></div>
      <div className="admin-form"><button type="button" title="Refresh events" aria-label="Refresh events" disabled={loading} onClick={reload}><FontAwesomeIcon icon={faRotate} /></button></div>
    </header>
    <div className="space-y-3 p-3">
      <div className="admin-form flex flex-wrap gap-2" role="group" aria-label="Event views">
        <button type="button" aria-pressed={tab === 'upcoming'} onClick={() => { setTab('upcoming'); setExpanded(false); }}>Upcoming ({upcoming.length})</button>
        <button type="button" aria-pressed={tab === 'mine'} onClick={() => { setTab('mine'); setExpanded(false); }}>My participation ({mine.length})</button>
      </div>
      {!currentUser ? <p className="text-sm text-gray-600">Sign in to view events.</p> : loading ? <p role="status" className="py-5 text-center text-sm"><FontAwesomeIcon icon={faCircleNotch} spin className="mr-2 motion-reduce:animate-none" />Loading events...</p> :
        error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> :
          !events.length ? <p className="py-4 text-sm text-gray-500">{tab === 'mine' ? 'No participation yet.' : 'No upcoming events.'}</p> :
            <div className="space-y-3">{visible.map(event => {
              const entry = mine.find(item => item.event.id === event.id)?.entry;
              const active = entry && ['interested', 'pending', 'confirmed'].includes(entry.status);
              return <article key={event.id} className="space-y-2 rounded-lg border border-gray-200 p-3">
                <EventCoverImage src={event.cover?.url} alt={event.cover?.alt || event.title} fallbackTitle={event.title} />
                <h3 className="break-words text-sm font-semibold text-gray-900">{event.title}{event.isPinned && <span className="ml-2 text-xs font-normal text-gray-500">Pinned</span>}</h3>
                <p className="text-xs text-gray-600">{formatParticipationDate(event)}</p>
                {event.location && <p className="break-words text-xs text-gray-600">{event.location}</p>}
                {event.status === 'cancelled' ? <p className="text-xs font-semibold text-red-700">Event cancelled</p> : entry && <p className={`text-xs font-semibold ${entry.status === 'confirmed' ? 'text-green-800' : 'text-gray-700'}`}>{participationLabels[entry.status]}</p>}
                {event.participation.mode !== 'none' && !active && !event.past && event.closedReason && <p className="text-xs text-gray-500">{event.closedReason}</p>}
                <div className="admin-form flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={() => open(event, 'view')}>{entry ? 'View participation' : 'View details'}</button>
                  {!active && entry?.status !== 'declined' && event.participation.mode !== 'none' && !event.closedReason && <button type="button" className="admin-primary-button" onClick={() => open(event, 'join')}>{participationAction(event)}</button>}
                </div>
              </article>;
            })}
              {events.length > limit && <div className="admin-form"><button type="button" className="w-full" onClick={() => setExpanded(value => !value)}><FontAwesomeIcon icon={expanded ? faChevronUp : faChevronDown} />{expanded ? 'Show fewer' : `Show ${events.length - limit} more`}</button></div>}
            </div>}
    </div>
    {selected && <EventParticipationDialog eventId={selected.id} initialIntent={selected.intent} onClose={() => setSelected(null)} onChanged={reload} />}
  </section>;
}
