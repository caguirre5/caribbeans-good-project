# Admin Broadcasts

Broadcasts is separate from Events. It uses the existing authenticated
`POST /email/sendCustomEmailToAllUsers` endpoint and the existing SES sender.
No extra npm packages, buckets, AWS services or environment variables are needed.

## Deployment

Back up the current backend file. These are the backend files to upload from
`docs/backend/Backend Str/Main/routes/` to the server's existing `routes/` folder
after publishing the frontend assets:

1. `broadcastEmailTemplate.js` (new, upload first).
2. `broadcastManager.js` (new).
3. `bulkEmailSender.js` (updated, upload after its two helper files).

Publish the frontend through the manual workflow first so that
`public/email/social/*.png` is available at the website's `/email/social/` path.
The four icons are served by the existing frontend bucket/CloudFront setup;
they need no new service or backend dependency. Then upload the backend files
and restart the existing process. `emailRoutes.js` does not need another change.
Do not replace unrelated backend files or reinstall packages.

The new sidebar section is **Admin > Broadcasts**. Its code is lazy-loaded and
checks the backend's `broadcasts-direct-v1` capability before loading its directory.
Upload all three backend files again for the simplified send flow; the frontend
will reject the earlier broadcasts-only backend. No new endpoint is added.

## Compose and Send

1. Create a message in **Messages**, or optionally reopen one under **Saved messages**.
2. Choose General announcement, Service update or Coffee update. Set the subject,
   and main heading. The hidden inbox snippet is generated automatically from
   the first paragraph/list (or the heading); there is no extra field to fill.
3. Add, reorder and remove paragraphs, section headings, bullet lists, action
   buttons and optional hosted images. No raw HTML is accepted by the editor.
4. Choose **All eligible users** or a union of recipient groups and selected
   accounts. Empty selections never fall back to everyone.
5. Review the desktop/mobile preview. It is generated on the server with the
   same renderer used for delivery and shown in a sandboxed iframe.
6. Select **Send message**. The confirmation dialog shows the subject, audience,
   recipient count and sample addresses. Confirm the checkbox and select the
   final **Send to N recipients** command. Saving or self-testing is not required.
7. The existing endpoint handles the `sendBroadcast` action with structured
   content, the message ID, revision, explicit confirmation and reviewed
   audience fingerprint. It re-resolves the audience before creating the send.
   Membership, eligibility, content or rendered-layout changes require an updated
   preview and a new confirmation. Empty selections never mean everyone.
8. Starting atomically stores the message snapshot and one stable
   `broadcast_{draftId}` job, then locks that message.
   Delivery still uses the existing short batches, rate control, pause/resume and
   selective retry behavior. Repeat clicks cannot create a second send for that
   message. Duplicate it or create a new message to intentionally send again.

**Save for later** is optional. Unsaved new messages and edited saved messages
use the same direct send path; there is no hidden auto-save request before sending.
Revision checks still protect a saved message edited elsewhere. Repeating the
same confirmed request after a lost response returns the existing job instead
of submitting it twice. Different content cannot reuse that message ID.

After final confirmation, the composer is replaced by a small circular loader
and then a send summary with **Send another message** and **View send history**.
The summary distinguishes accepted requests, unfinished sends, rejected or
uncertain requests, and empty/skipped sends. It does not claim mailbox delivery.
**Continue sending** appears only when recipients remain pending/in progress;
completed saved messages open their result, not a disabled editor with a resume
button. An unconfirmed initial response offers a status check of the same job,
never an automatic second send. The new-message action resets the form without
deleting prior history. No additional minimum loader delay is imposed.

The earlier `sendTestBroadcast` and `startBroadcast` actions remain available
for compatibility with older clients, retaining their old test requirements.
The current composer does not call them. It does not bypass authorization or
the shared sender's rate, lease, quota and duplicate protections.

The initial limits remain 500 unique eligible email recipients and a saved send
below 400 KB. Structured content is limited to 20 blocks and 80 KB. SES acceptance
is not proof of mailbox delivery; verify the actual mail in the recipient inboxes.

Images use existing HTTPS public website or content-bucket URLs; uploads are not
part of this version. S3 images must be in `images/` or `resourcelibrarygallery/`.
Order photos, contracts, arbitrary third-party images and non-HTTPS destinations
are rejected. Use permanent public URLs, not temporary signed links.

## Recipient Groups

Recipient groups are stored in `broadcastGroups`, not the existing `groups`
collection. They store user IDs, not independently maintained email addresses.
They never modify `users.groups`, coffee visibility, stock, roles or permissions.
Active, verified, non-disabled accounts with valid email addresses are selected
on the server and deduplicated. Eligibility is checked again before sending.

Group and draft updates have revision checks to prevent silent overwrites by
another admin. Removing a group affects future audiences. Already-started sends
retain their original snapshots and previews. Archiving a message retains its
send history. The selector initially lists the latest 50 draft records.

## Privacy and History

`broadcastDrafts` and `broadcastGroups` are server-only collections, like
`bulkEmailJobs` and `bulkEmailControl`. No browser `allow` rule is needed. The
reference rules explicitly deny direct access; verify production rules do not
grant these paths through a broader wildcard. Do not replace the whole deployed
rules file merely to add these denials.

Send history supports cursor-based older/newer pages without a new composite
index. Broadcasts filters the shared history to general/test sends; Events keeps
the combined view. Live progress, unknown outcomes and retry protections remain
shared. User documents and existing individual email endpoints are unchanged.

This is an operational portal broadcast tool, not a full marketing subscription
platform. It does not implement marketing consent, subscription preferences,
unsubscribe links, scheduling, arbitrary external mailing lists or attachments.
Add appropriate preferences and unsubscribe handling before promotional use.

## Verification

```powershell
node --test tests/broadcastsBackend.test.cjs tests/broadcasts.test.cjs tests/broadcastsDirect.test.cjs tests/broadcastsComposer.test.cjs tests/bulkEmailBackend.test.cjs tests/bulkEmail.test.cjs tests/sendCustomEmailBackend.test.cjs
npx --no-install tsc --noEmit
```

Tests use isolated fake Firestore, Auth and SES implementations and do not send
email. Browser layout and actual email-client rendering still require checking
after deployment. Create a recipient group containing only your two test
accounts, select **Groups and selected accounts**, choose that group and verify
the preview/confirmation count is exactly two. Send normally and check both
inboxes and history. These are real sends, without a `[TEST]` subject prefix;
do not select **All eligible users** for this check.

See `docs/caribbean-goods-email-standard.md` for the reusable email structure and
`docs/bulk-email.md` for the underlying sender's limits and recovery behavior.
