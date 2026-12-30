export type ParticipationMode = 'none' | 'interest' | 'registration';
export type ParticipationStatus = 'interested' | 'pending' | 'confirmed' | 'declined' | 'cancelled';
export type ParticipationConfig = { mode: ParticipationMode; approval: 'automatic' | 'manual'; capacity: number | null; closesAtMs: number | null; isOpen: boolean };
export const defaultParticipation = (): ParticipationConfig => ({ mode: 'none', approval: 'automatic', capacity: null, closesAtMs: null, isOpen: false });
export const defaultTripParticipation = (): ParticipationConfig => ({ ...defaultParticipation(), mode: 'registration', approval: 'manual', isOpen: true });
export type OriginTrip = { showInEvents: boolean; itinerary: string; recap: string; recapPublished: boolean };
export const newOriginTrip = (showInEvents: boolean): OriginTrip => ({ showInEvents, itinerary: '', recap: '', recapPublished: false });
export const MAX_EVENT_PHOTOS = 6;
export type EventAudience = { mode: 'all' } | { mode: 'invited'; userIds: string[] };
export const MAX_EVENT_INVITEES = 100;
export type EventCover = { fileKey: string; url: string; alt: string };
export type EventCoverDraft = EventCover | { dataUrl: string; alt: string };
export type ParticipationEvent = {
  id: string; title: string; description: string; location: string; tag: string; isPinned: boolean;
  status: 'draft' | 'published' | 'cancelled'; isAllDay: boolean; startDate: string | null; endDate: string | null;
  startAtMs: number | null; endAtMs: number | null; participation: ParticipationConfig; revision: number;
  remaining: number | null; closedReason: string | null; past: boolean; ended: boolean;
  cover?: EventCover | null;
  gallery?: EventCover[];
  videoId?: string | null;
  trip?: Pick<OriginTrip, 'showInEvents' | 'recapPublished'> & Partial<Pick<OriginTrip, 'itinerary' | 'recap'>> | null;
};
export type ParticipationEntry = { status: ParticipationStatus; revision: number; notes: string; reason: string; updatedAtMs?: number };
export type EventParticipant = ParticipationEntry & { uid: string; name: string; email: string; company: string; createdAtMs: number; updatedAtMs: number };
export type MyEventParticipation = { event: ParticipationEvent; entry: ParticipationEntry };
export type EventOverview = { version: number; serverNow: number; events: ParticipationEvent[]; mine: MyEventParticipation[] };
export type EventOperation = { operationId: string; eventId: string; action: string; changed: boolean; kind: string; createdAtMs: number;
  participantStatus?: ParticipationStatus;
  notifications: { total: number; pending: number; sending: number; sent: number; failed: number; unknown: number; skipped: number; lastClaimAtMs: number | null } };
export const participationLabels: Record<ParticipationStatus, string> = {
  interested: 'Interest registered', pending: 'Awaiting approval', confirmed: 'Registration confirmed', declined: 'Not approved', cancelled: 'Cancelled',
};
export const participationAction = (event: ParticipationEvent) => event.participation.mode === 'interest' ? "I'm interested" :
  event.participation.approval === 'manual' ? 'Request a place' : 'Sign up';
export const formatParticipationDate = (event: ParticipationEvent) => {
  if (event.isAllDay && event.startDate) {
    const label = (value: string) => new Date(value + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
    return `${label(event.startDate)}${event.endDate ? ` - ${label(event.endDate)}` : ''} / All day (Europe/London)`;
  }
  const label = (value: number) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  return event.startAtMs == null ? 'Date to be confirmed' : `${label(event.startAtMs)}${event.endAtMs ? ` - ${label(event.endAtMs)}` : ''} / ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
};
export const eventEmailNotice = (operation: EventOperation) => operation.notifications.unknown || operation.notifications.sending ?
  'The change is saved. Some email outcomes are unconfirmed; they will not be sent again automatically.' : operation.notifications.failed ?
  'The change is saved, but some emails were rejected.' : operation.notifications.pending ?
  'The change is saved. Pending email updates can be continued by an administrator.' : operation.notifications.total ?
  operation.notifications.skipped ? 'The change is saved. Older email updates were superseded; other email requests were accepted.' :
  'The change is saved. Email requests were accepted.' : 'The change is saved.';

export class EventParticipationError extends Error {
  constructor(message: string, public status = 0) { super(message); }
  get uncertain() { return !this.status || this.status >= 500; }
}
export async function eventParticipationRequest<T>(token: string, action: string, data: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${import.meta.env.VITE_FULL_ENDPOINT}/resourcelibray/event-participation`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...data, action }), signal: signal || AbortSignal.timeout(120000),
    });
  } catch { throw new EventParticipationError('The result could not be confirmed. Check the saved change before trying again.'); }
  let result;
  try { result = await response.json(); }
  catch { throw new EventParticipationError('The event service returned an unreadable response.', response.ok ? 0 : response.status); }
  if (!response.ok) throw new EventParticipationError(result.error || 'The change could not be completed.', response.status);
  return result;
}
