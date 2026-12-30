import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { eventParticipationRequest, type EventOperation, type ParticipationEntry, type ParticipationEvent } from '../utils/eventParticipation';
import useEventMutation from './useEventMutation';

export default function useEventParticipationFlow(eventId: string, initialIntent: 'join' | 'view', onChanged: () => void) {
  const { currentUser } = useAuth();
  const mutation = useEventMutation();
  const [details, setDetails] = useState<{ event: ParticipationEvent; entry: ParticipationEntry | null } | null>(null);
  const [intent, setIntent] = useState<'join' | 'view' | 'withdraw'>(initialIntent);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState<EventOperation | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(''); setDetails(null);
    const load = async () => {
      try {
        if (!currentUser) throw new Error('Please sign in.');
        const value = await eventParticipationRequest<NonNullable<typeof details>>(await currentUser.getIdToken(), 'details', { eventId });
        if (!cancelled) setDetails(value);
      } catch (failure) { if (!cancelled) setError(failure instanceof Error ? failure.message : 'Could not load event details.'); }
      finally { if (!cancelled) setLoading(false); }
    };
    void load();
    return () => { cancelled = true; };
  }, [eventId, currentUser, refresh]);

  const saved = (value: EventOperation) => { setResult(value); onChanged(); };
  const event = details?.event, entry = details?.entry;
  const active = !!entry && ['interested', 'pending', 'confirmed'].includes(entry.status);
  const confirm = async () => {
    if (!details) return;
    const value = await mutation.perform(intent === 'withdraw' ? 'withdraw' : 'join', {
      eventId, expectedRevision: details.event.revision, expectedEntryRevision: details.entry?.revision || 0, notes,
    });
    if (value) saved(value);
  };
  const refreshDetails = () => { setRefresh(value => value + 1); mutation.clearError(); };
  const dismissResult = () => {
    setResult(null); setIntent('view'); setNotes(''); refreshDetails();
  };
  return { currentUser, event, entry, active, intent, setIntent, loading, error, notes, setNotes, mutation,
    result, saved, confirm, refreshDetails, dismissResult,
    withdrawLabel: entry?.status === 'interested' ? 'Withdraw interest' : entry?.status === 'pending' ? 'Cancel request' : 'Cancel registration' };
}

export function participationOutcome(result: EventOperation) {
  return result.participantStatus === 'pending' ? 'Your request is awaiting approval. No place is reserved yet.' :
    result.participantStatus === 'interested' ? 'Your interest has been recorded. This is not a reservation.' :
    result.participantStatus === 'confirmed' ? 'One place is confirmed for your account.' : 'Your participation has been cancelled.';
}
