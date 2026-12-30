import { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight, faPause, faPlay, faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { doc, getDoc, getFirestore } from 'firebase/firestore';
import { bulkEmailRequest, bulkEmailSucceeded, type BulkEmailJob } from '../utils/bulkEmail';

export function BulkEmailResult({ job }: { job: BulkEmailJob }) {
  return <div role="status" className="text-xs text-gray-700 flex flex-wrap gap-x-4 gap-y-1">
    <span>Accepted by SES: <b>{job.sent}</b> / {job.eligibleEmails}</span>
    <span>Pending: <b>{job.pending + job.sending}</b></span>
    <span>Rejected: <b>{job.failed}</b></span>
    <span>Uncertain: <b>{job.unknown}</b></span>
    <span>Skipped: <b>{job.skipped}</b></span>
  </div>;
}

export default function BulkEmailHistory({ revision, disabled, activeJob, onPause, onResume }: {
  revision: number; disabled: boolean;
  activeJob: BulkEmailJob | null;
  onPause: () => void;
  onResume: (job: BulkEmailJob, retry: boolean) => Promise<void>;
}) {
  const [jobs, setJobs] = useState<BulkEmailJob[]>([]);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const [previous, setPrevious] = useState<(string | null)[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [draftEvents, setDraftEvents] = useState<string[]>([]);
  const displayedJobs = activeJob ? [activeJob, ...jobs.filter(job => job.id !== activeJob.id)] : jobs;
  useEffect(() => { setBefore(null); setPrevious([]); }, [revision]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void bulkEmailRequest<{ jobs: BulkEmailJob[]; nextCursor?: string | null }>({ action: 'list', ...(before ? { before } : {}) }, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setJobs(data.jobs); setNextCursor(data.nextCursor || null); setError(''); setDraftEvents([]);
        const ids = [...new Set(data.jobs.flatMap(job => job.purpose === 'event_publish' && job.eventId && bulkEmailSucceeded(job) ? [job.eventId] : []))];
        void Promise.allSettled(ids.map(async id => {
          const event = await getDoc(doc(getFirestore(), 'companyEvents', id));
          return event.data()?.status === 'draft' ? id : null;
        })).then(drafts => {
          if (!controller.signal.aborted) setDraftEvents(drafts.flatMap(draft => draft.status === 'fulfilled' && draft.value ? [draft.value] : []));
        });
      })
      .catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load email history.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision, refresh, before]);

  const resume = async (job: BulkEmailJob, retry: boolean) => {
    setError('');
    try { await onResume(job, retry); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not continue the send.'); }
    finally { setRefresh(value => value + 1); }
  };

  return <section className="mt-6 border-t border-gray-200 pt-4">
    <div className="flex justify-between items-center gap-3 mb-3">
      <h3 className="text-base font-semibold text-gray-900">Recent Email Sends</h3>
      <div className="flex items-center gap-2">
      {disabled && <button type="button" onClick={onPause}
        className="text-xs border border-gray-300 rounded-lg px-3 py-2 inline-flex items-center gap-2">
        <FontAwesomeIcon icon={faPause} />Pause
      </button>}
      <button type="button" title="Refresh email history" aria-label="Refresh email history"
        disabled={disabled || loading} onClick={() => { setBefore(null); setPrevious([]); setRefresh(value => value + 1); }}
        className="h-9 w-9 border border-gray-300 rounded-lg disabled:opacity-50">
        <FontAwesomeIcon icon={faRotateRight} />
      </button>
      </div>
    </div>
    {error && <p role="alert" className="text-sm text-red-700 mb-3">{error}</p>}
    {!loading && !error && displayedJobs.length === 0 && <p className="text-sm text-gray-500">{previous.length ? 'No sends on this page.' : 'No email sends yet.'}</p>}
    <div className="divide-y divide-gray-200">
      {displayedJobs.map(job => <div key={job.id} className="py-3 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 break-words">
            <p className="text-sm font-semibold text-gray-900">{job.isTest ? 'TEST / ' : ''}{job.subject.replace(/^\[TEST\]\s*/, '')}</p>
            <p className="text-xs text-gray-500">{new Date(job.createdAt).toLocaleString()} / {job.status.replace(/_/g, ' ')}</p>
            {job.purpose !== 'general' && <p className="text-xs text-gray-500">{job.purpose === 'event_publish' ? 'Event publication' : 'Event reminder'}</p>}
            {job.audienceLabel && <p className="text-xs text-gray-500 break-words">{job.audienceLabel}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {(job.pending > 0 || job.sending > 0 || (job.purpose === 'event_publish' && job.eventId && bulkEmailSucceeded(job) && draftEvents.includes(job.eventId))) &&
              <button type="button" disabled={disabled} onClick={() => void resume(job, false)}
                className="text-xs border border-gray-300 rounded-lg px-3 py-2 inline-flex items-center gap-2 disabled:opacity-50">
                <FontAwesomeIcon icon={faPlay} />Resume
              </button>}
            {job.failed > 0 && <button type="button" disabled={disabled} onClick={() => void resume(job, true)}
              className="text-xs border border-gray-300 rounded-lg px-3 py-2 inline-flex items-center gap-2 disabled:opacity-50">
              <FontAwesomeIcon icon={faRotateRight} />Retry rejected
            </button>}
          </div>
        </div>
        <BulkEmailResult job={job} />
        {job.unknown > 0 && <p className="text-xs text-amber-800">Uncertain results require checking SES. No automatic retry.</p>}
        {job.issues.length > 0 && <details className="text-xs text-gray-600">
          <summary className="cursor-pointer">Recipient issues</summary>
          <ul className="mt-2 space-y-1">
            {job.issues.map(issue => <li key={issue.email} className="break-words">{issue.email}: {issue.state} / {issue.error}</li>)}
          </ul>
        </details>}
      </div>)}
    </div>
    <div className="flex justify-end gap-2 mt-3">
      <button type="button" title="Newer sends" aria-label="Newer sends" disabled={disabled || loading || !previous.length}
        onClick={() => { setBefore(previous[previous.length - 1]); setPrevious(previous.slice(0, -1)); }}
        className="h-9 w-9 border border-gray-300 rounded-lg disabled:opacity-50"><FontAwesomeIcon icon={faChevronLeft} /></button>
      <button type="button" title="Older sends" aria-label="Older sends" disabled={disabled || loading || !nextCursor}
        onClick={() => { setPrevious([...previous, before]); setBefore(nextCursor); }}
        className="h-9 w-9 border border-gray-300 rounded-lg disabled:opacity-50"><FontAwesomeIcon icon={faChevronRight} /></button>
    </div>
  </section>;
}
