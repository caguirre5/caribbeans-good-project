# Administrative Sample Requests

Admin > Samples has a Create sample request action. It uses the shared Events
form styles, an editable form, review/confirmation, circular sending indicator,
and a saved-request result with View request / Create another actions.

## Customer And Contact Handling

- Choose an active registered customer, choose a previous guest contact, or
  enter a new contact without an account.
- One searchable customer picker filters by name, email or company and allows
  selection in the same field, with arrow/Enter navigation, Escape to dismiss
  suggestions, and an inline clear action. Guest contacts are derived
  from administrative sample history and deduplicated by normalized email.
  There is no new contact collection, account creation or invitation.
- Selecting a previous contact copies the latest shipping snapshot. Editing
  that copy never changes an older request or the account profile.
- The administrator is the actual `createdBy`. `customerUid` identifies the
  selected registered customer and is null for a guest. The source, creator
  email and company are retained in the request details.
- If the email is already registered, select that account instead. Inactive
  or disabled accounts must have their access reviewed, not be disguised as
  guest contacts. The backend checks Firebase Authentication as well as users.
- An old guest request can be explicitly linked from its details to an active,
  verified customer record with the same email. This is audited and does not
  change original addresses, items, dates or creator, and sends no emails.
  Matching emails never automatically link historical requests.

## Quantities And Security

Customers retain the existing six-sample limit and direct Firestore flow.
Administrative requests have no six-sample or six-coffee business limit.
Quantities must be positive safe integers; duplicate coffees are rejected;
each coffee must still be explicitly enabled for samples at commit time.
Commercial availability, reservations and active-stock flags do not limit
samples, and no stock is deducted or reserved.

The protected endpoint is `POST /resourcelibray/admin-samples`, mounted in
`awsRoutes.js`, with actions customers, create, status and link. It requires a
revocation-checked Firebase ID token and an active admin/developer user record.
Creation and linking recheck the administrator inside the transaction.
The backend validates every item and creates its own inventory snapshots.
It uses the Admin SDK so the existing bounded client rules are not weakened.
The platform's document-size and transaction limits still apply; an oversized
request is rejected before saving/sending, with a request to split it.

Requests start pending and use the existing dispatch/reopen flow. Creation and
its audit log commit atomically. The ID is stable through submission/recovery;
replays with that ID never create another request or resend notifications.
An ID reused for different content or another administrator is rejected.

## Notifications And Recovery

The request is committed before any SES calls. The three existing staff
recipients receive the internal operational template. Customer confirmation is
optional, enabled by default, and uses the approved social-footer shell.
Guest confirmations have no portal action. Notes are customer-visible.
There is no new sample-dispatch email in this change.

Only the winning creator attempts notifications, with SDK send retries disabled.
Email errors do not undo a saved request or invite resubmission. Network send
outcomes can be unconfirmed. If the response is lost, Check saved request reads
the same ID without sending; a definitely missing request can be confirmed again
with that same ID. No automatic email retries are introduced. A process crash
after commit can leave notifications pending; check actual delivery before any
manual follow-up. This avoids treating an uncertain send as permission to resend.

## Publish Order

No server, cloud changes, live requests or emails are needed for local tests.
Deploy manually after reviewing the changes:

1. Back up the deployed `routes/awsRoutes.js`.
2. Upload the new `routes/sampleAdmin.js` and updated `routes/awsRoutes.js`
   from `docs/backend/Backend Str/Main/routes/`. Keep the existing
   `customerEmailTemplate.js`, `broadcastEmailTemplate.js` and
   `internalEmailTemplate.js` in place. No change to server.js, environment
   variables, packages, DNS or service plans is needed.
3. Restart the existing backend and check startup logs.
4. In the sampleRequests get/list rules only, add the optional
   `customerUid` ownership condition shown in `firestore-with-samples.rules`.
   Keep create/update/delete rules and all other collection permissions intact.
   This permits authenticated linked customers to read their own records; it
   does not add a customer-facing Samples screen or allow changing the owner.
5. Publish the frontend using the existing workflow. That workflow does not
   upload the backend or publish Firestore rules.
6. Use authorized test contacts to check registered/guest creation, reuse of an
   old address, optional customer email, >6 quantities and >6 coffees, no stock
   changes, dispatch/reopen, and explicit same-email account linking.

Rollback: restore the prior frontend first and then the backed-up awsRoutes.js.
Keep historical records; old requests remain compatible. Do not remove previous
customer ownership access without reviewing the impact on linked requests.

## Verification

```powershell
node --test tests/adminSamples.test.cjs tests/adminSamplesBackend.test.cjs tests/sampleRequests.test.cjs tests/internalNotifications.test.cjs tests/customerEmails.test.cjs
npx --no-install tsc --noEmit
```

`tests/adminSamples.browser.cjs` optionally exercises the real form in Playwright
at desktop/mobile sizes, with fake auth, inventory and backend. It requires a
locally available Playwright runtime/browser; neither is added to dependencies.
It starts no app server and blocks all external requests. Set
PLAYWRIGHT_MODULE_PATH / PLAYWRIGHT_CHANNEL when using a bundled runtime/browser.
