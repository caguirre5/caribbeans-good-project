import { useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { EventParticipationError, eventParticipationRequest, type EventOperation } from '../utils/eventParticipation';

type Attempt = { action: string; data: Record<string, unknown> };
export default function useEventMutation() {
  const { currentUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const attempt = useRef<Attempt | null>(null);
  const locked = useRef(false);
  const run = async (saved: Attempt, checking = false): Promise<EventOperation | null> => {
    if (locked.current) return null;
    if (!currentUser) { attempt.current = null; setError('Please sign in again.'); return null; }
    locked.current = true; setBusy(true); setError(''); setCanRetry(false);
    try {
      const result = await eventParticipationRequest<EventOperation>(await currentUser.getIdToken(), checking ? 'operationStatus' : saved.action,
        checking ? { operationId: saved.data.operationId } : saved.data);
      attempt.current = null; setUncertain(false); return result;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The change could not be completed.');
      if (checking && failure instanceof EventParticipationError && failure.status === 404) { setCanRetry(true); setUncertain(true); }
      else if (checking || !(failure instanceof EventParticipationError) || failure.uncertain) setUncertain(true);
      else { attempt.current = null; setUncertain(false); }
      return null;
    } finally { locked.current = false; setBusy(false); }
  };
  return { busy, error, uncertain, canRetry,
    perform: (action: string, data: Record<string, unknown>) => {
      if (locked.current || attempt.current) return Promise.resolve(null);
      const saved = { action, data: { ...data, operationId: crypto.randomUUID(), confirmed: true } };
      attempt.current = saved; return run(saved);
    },
    check: () => attempt.current ? run(attempt.current, true) : Promise.resolve(null),
    retry: () => attempt.current && canRetry ? run(attempt.current) : Promise.resolve(null),
    clearError: () => setError(''),
  };
}
