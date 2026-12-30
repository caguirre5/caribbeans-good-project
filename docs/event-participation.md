# Event Participation

## Scope

Events and Origin Trips in the signed-in portal. No payments, guest
registrations, waiting list, commercial inventory changes or automatic
marketing subscriptions are added.
Existing events without participation settings remain informational events.
One active portal account can hold one place per event, not a group booking.

## Administrator

Create/edit an event using the existing Events form. New events still start as
Draft. Participation modes are:

- No participation: view details only; the default for existing and new events.
- Show interest: records interest, without reserving a place.
- Registration: automatic confirmation or administrator approval.

Registration supports optional capacity. A blank capacity is unlimited.
Only confirmed registrations consume places; pending requests do not reserve
capacity. The last place and concurrent approvals are checked in Firestore
transactions. A full event does not accept further requests; there is no waitlist.

Participation can be closed manually or by an optional deadline. The deadline
cannot be later than the start. Registration/interest closes at the start even
if no deadline was entered. Timed inputs use the administrator's local time zone;
all-day dates use Europe/London, including daylight-saving changes.

The participants icon opens the searchable, status-filtered list. Administrators
can approve pending registrations, decline interest/requests, or cancel a
confirmed registration. Decisions require confirmation and may include an
optional note visible to the customer. Cancelling a place releases capacity.
Approval rechecks the customer's active account and available places.

Once any participation history exists, the mode cannot be changed and the event
cannot be deleted. Close participation or cancel the event instead. Capacity
cannot be reduced below confirmed places. Changing from manual to automatic
approval does not silently approve existing pending requests. A cancelled event
with history cannot be reopened: create another event.

Saving title, date, time or location changes on a published event queues updates
to active participants. Cancelling queues a cancellation notice. The save dialog
requires confirmation when history exists. Cancelled-event counts remain
historical and are not valid reservations.

## Customer

The portal Events panel offers Upcoming and My participation. Customers can
review current details, add an optional message, and explicitly confirm interest
or registration. Pending, interested and confirmed states are distinguished.
My participation retains past, declined, withdrawn and cancelled-event records.

Customers can withdraw interest or cancel their request/registration before the
event starts, even after the participation deadline. After a withdrawal, another
request uses the same account/event record and is allowed after a short 30-second
cooldown. Declined requests require contacting the team instead of resubmitting.

The view refreshes after changes and has a manual refresh control. Opening the
dialog fetches current details. Backend validation is authoritative when a view
is stale, capacity changes, or another administrator makes a decision.

## Visibility And Invitations

Under Publication > Visibility, **All active portal accounts** is the default,
including for existing events without a visibility setting. **Invited people
only** lets an administrator select up to 100 active accounts by name or email.
Use **Invite myself** for a test that only your account can see. The selection
belongs to this event alone; it is not saved as a reusable group.

Publishing a restricted event does not send an announcement, and choosing
invitees does not send email. Explicit event reminders are restricted to
eligible invitees. Removing an invitation stops access to the record and
prevents queued reminders from being sent when their recipients are next
checked; it cannot recall a delivered email. An administrator must resolve any
active interest, request or registration before removing that account.

Visibility is enforced by the backend for lists, details and participation.
An Origin Trip shown in Events uses the same invitations in both views. The
selection is not returned to customers. Cover/gallery URLs and YouTube videos
retain their existing public access; do not use them for confidential media.
Deploy the audience checks in both backend handlers and confirm direct reads of
`companyEvents` are admin/developer-only before creating restricted records.

## Origin Trips

An origin trip is an ordinary event record with a `trip` section, not a copy or
a separate registration system. Use either admin view to edit the same record:

- **Events:** mark an event as an Origin trip to add it to Origin Trips when
  published. This keeps Events visibility on initially.
- **Origin Trips:** create a departure draft with Registration and manual
  approval by default. Enable Also show in Events when it should also appear in
  the dashboard's Upcoming list. Publish a trip by reviewing its publication
  status and saving; this does not start a broadcast.
- **Both:** registration is required for trips; automatic confirmation remains
  available. An event with interest history cannot become a registration trip.
  Once a trip has registrations, it cannot lose its trip classification.
- **Past trips:** add an itinerary and optional retrospective, photos or video.
  Enable Publish in Past trips after the trip ends. A cancelled trip cannot
  appear as a completed trip. Merely passing the end date does not publish a
  retrospective, and an archived trip never accepts registrations.

The trip card opens the same registration dialog directly. Requests, confirmed
places, cancellations and approval decisions have one event ID and one account
record, regardless of entry point. Trip-only departures that a customer joined
remain in Events > My participation even when excluded from Upcoming.

The Events API returns only summary data for lists and retrieves full gallery,
itinerary and video information in the detail dialog. Retrospective text is
returned only for a published, ended trip with its retrospective enabled. The
Firestore event collection is admin-readable only; deploy those rules before
entering unpublished retrospective text. Media files in the existing content
bucket are public even when the record is a draft.

## Event Media And Field Help

The optional cover can be selected, previewed, replaced or detached in the Events
form. The image is also displayed in the admin list, customer list and event
details. If no cover is selected, the first gallery photo serves as the cover.
If there is no photo or the cover fails to load, the customer sees a branded
fallback. Optional image descriptions supply alternative text. The editor
supports up to six additional photos with ordering and removal; the customer
detail opens photos at a larger size when there is a gallery.

One optional YouTube video link (including short links) is accepted. The server
validates and stores its video ID, not a custom embed or HTML. The player loads
only after Play video is pressed. Direct video uploads are not part of this
version; the video must allow embedding for it to play in the portal.

Information icons are limited to participation mode, registration confirmation,
capacity and the closing deadline. Click/tap or activate with Enter/Space to
open them; hover and focus alone do not open help. They explain informational
events, non-reserving interest, registration, automatic/manual approval,
confirmed-only capacity and deadlines. Activate again, press Escape or select
another field to dismiss the help.

JPG, PNG and WebP files up to 12 MB use the existing photo preparation utility:
resize to at most 1600 pixels, convert to JPEG and enforce a 2 MB result. No
upload occurs when selecting, replacing, removing or abandoning a local preview.
Saving submits the prepared cover and gallery photos through the existing Events endpoint. The
backend requires admin/developer access, checks the JPEG data and size, and writes
to `EventCovers/{eventId}/{contentHash}.jpg` in the current content S3 bucket.
No new route, package, bucket, environment variable or Firestore rule is needed
for covers beyond the Events setup described below. Deploy the updated
`eventParticipation.js` AND `awsRoutes.js`; the latter passes the existing S3
client to the handler.

Firestore stores canonical URLs, file keys and alternative text, never the
image bytes. Media and visibility edits do not send participant updates or change
existing publication/reminder email templates. The stored files are public:
do not upload personal or confidential material. Existing S3 permissions for
the current content bucket must permit writing/serving the EventCovers prefix.
No bucket policy is changed by this implementation.

Upload failure before saving leaves the event unchanged and the form editable.
Content-addressed keys keep retries from creating duplicate image versions.
Previous files are intentionally retained when replacing/removing a cover or
deleting an event; no storage delete is attempted during a database save. A
database failure or stale concurrent edit after upload can leave an unreferenced
image. Future cleanup must identify unreferenced versions first; do not delete
an entire prefix blindly. Retained versions use normal existing S3 storage.

## Reliability And Emails

Every mutation has a stable operation ID. The event/participant change, counters,
audit record and notification outbox are persisted together before sending.
Double clicks and replaying the same operation do not create another place or
email. A lost response offers Check saved change; retry is offered only when that
reference was not found, using the original operation ID and payload.

New participation emails use the existing customer shell, including the social
footer, plus a plain-text alternative. These cover interest, pending requests,
confirmation, declined requests, withdrawals, changed details and cancellation.
Publication/reminder broadcasts retain their existing templates and bulk engine.
Their shared send history is only in Broadcasts > Send history, including
recovery of unfinished event broadcasts and reminders. The event-specific
participation email updates remain in the event's Participants dialog.

The first batch of up to five notification recipients is processed after saving.
Larger event updates show pending emails in Participants > Email updates; an
administrator must continue them there. Processing can be paused between batches.
There is no background scheduler, new service, or automatic retry. Recipients are
spaced within each batch; the existing SES account quotas still apply.

An accepted SES request is not proof of inbox delivery. A failed or unconfirmed
email never rolls back a saved participation. Rejected/uncertain sends are not
automatically resent. A persisted in-flight batch can be reviewed after two
minutes and marked unconfirmed without sending again. Administrators should
resolve delivery issues manually rather than creating duplicate registrations.
Before sending, the backend rechecks account activity, email address and current
participation; superseded/ineligible recipients are skipped. Change notices show
the current event details at processing time.

## Backend And Data

The new authenticated endpoint is:

`POST /resourcelibray/event-participation`

The existing router prefix spelling is intentional. No new package, environment
variable, server mount, AWS plan, DNS record or Firebase index is required.
Firebase Admin and SES use the existing backend configuration.

- `companyEvents`: existing metadata plus optional participation settings,
  revision, counters, distinct participant count, cover/gallery references,
  optional video ID, editorial trip data and per-event visibility.
- `eventParticipants`: one server-owned record per event/account, including
  status, profile snapshot, notes, revisions and timestamps.
- `eventParticipationOperations`: server-only operations and notification state.
- `systemLogs`: audit records for changes and manual uncertain-send reviews.

All API actions verify Firebase tokens with revocation checking and require an
active, non-disabled user document. Configuration, decisions, participant lists
and mail-history management require an admin/developer role. Customers can read
only their own participation and published event details. Names, emails and
ownership come from the authenticated account, not submitted recipient fields.

The implementation uses existing single-field equality queries and sorts in
memory. Lists are paginated in the UI, not at the database. The notification
outbox has a document-size guard: oversized updates are rejected before saving,
not partially applied. For very large audiences, a separate chunked job design
would be needed.

## Publication Checklist

Local implementation does not publish the API or Firebase rules automatically.
Keep event administration quiet during this coordinated rollout:

1. Back up the deployed `routes/awsRoutes.js` and current Firestore rules.
2. Upload `eventParticipation.js`, `eventAudience.js` and `bulkEmailSender.js`
   from `docs/backend/Backend Str/Main/routes/` into the deployed backend's
   `routes/` directory together. Back up existing versions first. The event
   handler and the bulk sender both use the new audience helper.
3. Upload the updated `docs/backend/Backend Str/Main/routes/awsRoutes.js` to that
   same directory and restart the existing backend process. Keep the current
   `customerEmailTemplate.js`, `broadcastEmailTemplate.js`, sample-admin handler
   and other route dependencies; do not replace the whole backend directory.
4. Verify the API is mounted before publishing the frontend. A signed-in test
   account's `overview` request should return version 1; a missing token returns
   401. Do not test by sending a real broadcast.
5. Publish the frontend using the existing workflow and apply only the three
   event rule blocks below before creating new trips or drafting recaps. If the
   deployed customer Events panel already uses the API, apply the rules first.
   Preserve unrelated rules. Pre-API customer panels must reload after this
   coordinated change; they can no longer read the event collection directly.
6. Before enabling registration for customers, verify a restricted test event:
   publish it without sending a reminder, then verify an invited account can
   open it and a separate, uninvited account cannot. If the API is unavailable,
   the new panel reports an error; it does not fall back to direct reads or writes.

If Events and Origin Trips are already deployed with the admin-only rules
below, no additional rule or route change is required for invitations. Update
the three backend files together, restart the existing process and publish the
frontend after verifying the endpoint.

Replace the existing `companyEvents` block and add the two new collection blocks
inside `/databases/{database}/documents`. The existing `isSignedIn`, `isAdmin`
and `isDeveloper` helpers must remain. Do not append a second permissive
`companyEvents` block: matching Firestore allow rules are combined.

```text
match /companyEvents/{eventId} {
  allow read: if isAdmin() || isDeveloper();
  allow create, delete: if false;
  allow update: if (isAdmin() || isDeveloper())
    && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['status', 'updatedAt'])
    && resource.data.status != 'cancelled'
    && request.resource.data.status == 'published'
    && request.resource.data.updatedAt == request.time;
}
match /eventParticipants/{participantId} {
  allow read, write: if false;
}
match /eventParticipationOperations/{operationId} {
  allow read, write: if false;
}
```

Only the existing publish-after-bulk-email acknowledgement may update event
status directly. All creation, editing, deletion, cancellation, counters and
participation changes now go through the validated backend. Review the deployed
rules for broader overlapping grants before publication. No cloud rule changes
are performed by the local test suite.

## Verification

```powershell
node --test tests/eventParticipation.test.cjs tests/eventParticipationBackend.test.cjs
npx --no-install tsc --noEmit
npm run build
```

`tests/eventParticipation.browser.cjs` also exercises the real components against
the isolated fake backend at desktop/mobile widths. It uses Playwright via the
installed module or `PLAYWRIGHT_MODULE_PATH`, with optional `PLAYWRIGHT_CHANNEL`.
It does not start the application server or send real email.
The browser checks cover both admin entry points, the trip card, deferred video
player, photo enlargement, shared registration state, and published recaps.

Controlled post-deployment checks: legacy informational event; interest with
withdrawal; automatic registration with one place and two accounts; pending
request approved/rejected by an admin; closed/deadline events; a cancelled event
retained in My participation; and actual receipt of a confirmation in a test
account. Real delivery and deployed rules require this separate controlled test.
