import { doc, getFirestore, runTransaction, serverTimestamp } from 'firebase/firestore';
import { bulkEmailSucceeded, type BulkEmailJob } from './bulkEmail';

export async function finishEventPublication(job: BulkEmailJob) {
  if (job.purpose !== 'event_publish' || !job.eventId || !bulkEmailSucceeded(job)) return false;
  const db = getFirestore();
  const eventRef = doc(db, 'companyEvents', job.eventId);
  // A saved send can finish publication without sending any duplicate email.
  await runTransaction(db, async transaction => {
    const event = await transaction.get(eventRef);
    if (!event.exists() || event.data().status === 'cancelled') {
      throw new Error('Email requests were accepted, but the event was deleted or cancelled and was not published.');
    }
    if (event.data().status !== 'published') transaction.update(eventRef, { status: 'published', updatedAt: serverTimestamp() });
  });
  return true;
}
