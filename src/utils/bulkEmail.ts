import { getAuth } from 'firebase/auth';

export type BulkEmailJob = {
  version: 2;
  id: string;
  subject: string;
  purpose: 'general' | 'event_publish' | 'event_reminder';
  eventId: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  totalUsers: number;
  eligibleEmails: number;
  pending: number;
  sending: number;
  sent: number;
  failed: number;
  unknown: number;
  skipped: number;
  status: string;
  busy: boolean;
  issues: { email: string; state: 'failed' | 'unknown'; error?: string; attempts: number }[];
  isTest?: boolean;
  draftId?: string | null;
  draftRevision?: number | null;
  templateVersion?: string | null;
  audienceLabel?: string;
};

export async function bulkEmailRequest<T>(payload: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Please sign in before sending email.');
  const base = import.meta.env.VITE_FULL_ENDPOINT;
  if (!base) throw new Error('Missing VITE_FULL_ENDPOINT');
  const token = await user.getIdToken();
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = window.setTimeout(abort, 25000);
  try {
    const response = await fetch(`${base}/email/sendCustomEmailToAllUsers`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || `Email operation failed (${response.status}). Check the saved send before trying again.`);
    if (data?.version !== 2) throw new Error('Update the backend before using bulk email.');
    return data as T;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The response was not confirmed. Check Broadcasts > Send history before resuming this saved send.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export async function startBulkEmail(payload: {
  jobId: string; subject: string; html: string; purpose: BulkEmailJob['purpose']; eventId: string | null;
}, signal?: AbortSignal) {
  // Older backends must never receive subject/html, because they send immediately.
  try { await bulkEmailRequest({ action: 'info' }, signal); }
  catch { throw new Error('Could not verify the bulk email service. Check your session and update the backend before sending.'); }
  return bulkEmailRequest<BulkEmailJob>({ ...payload, action: 'start' }, signal);
}

export const bulkEmailSucceeded = (job: BulkEmailJob) => job.sent > 0 &&
  job.pending === 0 && job.sending === 0 && job.failed === 0 && job.unknown === 0 &&
  job.sent + job.skipped === job.eligibleEmails;

export function bulkEmailProblem(job: BulkEmailJob) {
  if (job.unknown) return 'Some results are uncertain. Check SES before taking further action; uncertain recipients will not be retried.';
  if (job.failed) return 'Some requests were rejected. Open Broadcasts > Send history to retry only those recipients.';
  if (job.pending || job.sending) return 'The send is saved but unfinished. Resume it from Broadcasts > Send history.';
  return 'No eligible recipients received a send request. The event has not been published automatically.';
}

function pause(signal: AbortSignal, delay: number) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new Error('Email sending paused. Resume it from Broadcasts > Send history.')); return; }
    const abort = () => { window.clearTimeout(timer); reject(new Error('Email sending paused. Resume it from Broadcasts > Send history.')); };
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export async function runBulkEmailJob(jobId: string, retryFailed: boolean, signal: AbortSignal,
  onProgress: (job: BulkEmailJob) => void) {
  let idleDeadline = Date.now() + 60000;
  let progressKey = '';
  let action = retryFailed ? 'retry' : 'process';
  let job: BulkEmailJob;
  do {
    job = await bulkEmailRequest<BulkEmailJob>({ action, jobId }, signal);
    onProgress(job);
    const nextKey = [job.pending, job.sending, job.sent, job.failed, job.unknown, job.skipped].join(':');
    if (nextKey !== progressKey) { progressKey = nextKey; idleDeadline = Date.now() + 60000; }
    if (!job.busy) action = 'process';
    if ((!job.pending && !job.sending && !job.busy) || Date.now() >= idleDeadline) return job;
    await pause(signal, job.busy ? 2000 : 500);
  } while (!signal.aborted);
  return job;
}
