import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { eventParticipationRequest, type EventOverview } from '../utils/eventParticipation';

export default function useEventOverview() {
  const { currentUser } = useAuth();
  const [overview, setOverview] = useState<EventOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setOverview(null); setLoading(true); setError('');
    if (!currentUser) { setLoading(false); return; }
    const load = async () => {
      try {
        const result = await eventParticipationRequest<EventOverview>(await currentUser.getIdToken(), 'overview');
        if (!cancelled) setOverview(result);
      } catch (failure) { if (!cancelled) setError(failure instanceof Error ? failure.message : 'Could not load events.'); }
      finally { if (!cancelled) setLoading(false); }
    };
    void load(); return () => { cancelled = true; };
  }, [currentUser, refresh]);
  return { currentUser, overview, loading, error, reload: () => setRefresh(value => value + 1) };
}
