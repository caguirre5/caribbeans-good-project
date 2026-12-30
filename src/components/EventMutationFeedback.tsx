import type useEventMutation from '../hooks/useEventMutation';
import type { EventOperation } from '../utils/eventParticipation';

export default function EventMutationFeedback({ mutation, onResolved }: {
  mutation: ReturnType<typeof useEventMutation>; onResolved: (result: EventOperation) => void;
}) {
  return <>{mutation.error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{mutation.error}</p>}
    {mutation.uncertain && <div className="admin-form space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
      <p className="text-sm text-amber-900">Do not submit another change until this result is checked.</p>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={mutation.busy} onClick={async () => { const result = await mutation.check(); if (result) onResolved(result); }}>Check saved change</button>
        {mutation.canRetry && <button type="button" disabled={mutation.busy} onClick={async () => { const result = await mutation.retry(); if (result) onResolved(result); }}>Retry same change</button>}</div>
    </div>}</>;
}
