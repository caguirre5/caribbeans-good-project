# Bulk Email

Only the existing `POST /email/sendCustomEmailToAllUsers` endpoint changes.
The four individual email endpoints and their payloads remain unchanged.
The new implementation uses the installed Firebase Admin and AWS SDK v2 packages
and Node's built-in crypto module. No npm installation, new bucket, queue,
additional AWS service or environment variable is needed.

## Deployment Order

1. Back up the server's current `routes/emailRoutes.js`.
2. Upload **both** `routes/emailRoutes.js` and `routes/bulkEmailSender.js` from
   `docs/backend/Backend Str/Main/routes/` into the server's existing routes folder.
3. Restart the existing backend process using its actual process name.
4. Commit and publish the frontend, including `src/utils/bulkEmail.ts` and
   `src/components/BulkEmailHistory.tsx`.
5. Verify the admin's `users/{uid}` record has `roles: ['admin', ...]`,
   `isActive: true`, and is not disabled. Firebase token revocation is checked.

Do not upload only `emailRoutes.js`: it imports the new local helper file.
No service credentials or account keys belong in the repository.
The frontend checks protocol version 2 without sending message content first,
so older backends will not accidentally execute their old test-email branch.

## Storage and Access

The backend creates `bulkEmailJobs/{jobId}` and `bulkEmailControl/sender` on first
use. Jobs contain the frozen message, recipient snapshot, initiating admin UID,
timestamps, attempt IDs, SES message IDs and recipient outcomes. These documents
must not allow direct browser reads or writes. The reference Firestore rules
deny client access; the Admin SDK accesses them on the server. No client-side
`allow` rule is needed. Verify production rules do not contain a broader rule
that grants access to these collections.

SES and Firestore usage still generates its normal service usage; this does not
make email delivery or database operations unlimited or unmetered.

## Sending and Recovery

- `info`, `start`, `status`, `process`, `retry` and `list` are actions on the same
  authenticated endpoint. Only active administrators can call them.
- Starting saves a snapshot; it does not send mail. Recipients must have a valid
  email and `isActive: true`, `emailVerified: true`, `disabled !== true` in their
  Firestore user record. Emails are normalized and deduplicated. Eligibility and
  the email address are checked again before each attempt.
- This deliberately bounded implementation supports up to **500 unique recipients**
  and a saved initial document below 400 KB, including HTML (maximum 250 KB).
  Larger sends are rejected before sending and require a queue-backed sender.
- Each process call handles at most five recipients within a short processing
  window. Sending is sequential and conservatively paced to at most one recipient
  per second, or half the SES account rate if lower. Quotas are queried when
  permitted; if `ses:GetSendQuota` is unavailable, pacing defaults to one per
  second and SES quota rejections are recorded. Bulk pacing does not control the
  separate transactional routes or other applications using the same SES account.
- A Firestore lease serializes bulk processing across browser tabs, backend
  processes and jobs. The lease expires after interruptions.
- SDK automatic retries are disabled **only for this bulk sender**. Explicit
  SES rejections can be retried from history. Network failures, server failures,
  lost result commits and interrupted in-flight attempts are marked uncertain;
  they are never automatically resent. This favors avoiding duplicates over
  guessing whether an interrupted request was delivered.
- An accepted request is not proof of delivery to the mailbox. Delivery, bounce
  and complaint tracking would require separate SES event integration.
- Publishing has a stable `publish_{eventId}` send ID. Reopening or resuming it
  cannot resend accepted recipients. Each explicitly opened reminder has a new
  ID; subsequent attempts in that dialog reuse it. Review unfinished reminders
  in history before intentionally creating another reminder for the same event.
- The panel drives short batches until finished or paused, and pauses after a
  minute without progress. Any remainder is saved for **Resume**. **Pause** or
  leaving the page aborts further browser requests, but a
  batch already running on the server may finish. This is **not** a background
  worker and does not automatically resume after a browser/server restart.
- Recent Email Sends shows the latest ten jobs, counts, failed/uncertain
  recipients, **Resume**, and **Retry rejected**. Accepted recipients are not
  retried. Empty or partially failed sends do not automatically publish events.
  Deleted/cancelled events block further batches; completing an email job cannot
  silently republish a cancelled event.

If a request times out, refresh history rather than creating another send. An
interrupted lease may take up to 45 seconds to expire. Uncertain outcomes need
manual investigation in SES/server logs; there is no guarantee of exactly-once
email delivery across SES and Firestore. No automatic retries are used for them.

## Verification

Focused mocked tests (no SES/Firebase network calls):

```powershell
node --test tests/bulkEmailBackend.test.cjs tests/bulkEmail.test.cjs tests/sendCustomEmailBackend.test.cjs
```

The focused mocked sender tests have been executed without service calls.
Publishing via the workflow also runs the focused tests before building.
Before a real send, check the intended eligible audience and the SES account
limits. A real broadcast requires an explicit admin confirmation in the panel.
The Broadcasts extension adds a separate structured composer and recipient
groups; see `docs/broadcasts.md` and its updated three-file deployment order.
Marketing consent/subscription management is not included.
