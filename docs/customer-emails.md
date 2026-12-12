# Customer Emails

These existing customer messages now reuse the approved white customer layout,
logo, green/sage horizontal divider and four social icons. Internal staff
notifications retain their separate operational template.

## Scope

| Message | Existing endpoint / sender |
| --- | --- |
| Welcome after access approval | `/email/sendWelcomeEmail` |
| Access request received, still pending review | `/email/sendAccessRequestEmail` |
| Order receipt | `OrderOptions` through `/email/sendCustomEmail` |
| Order status, tracking and applicable dispatch photo | `OrdersList` through `/email/sendCustomEmail` |
| Sample request received | `SampleForm` through `/email/sendCustomEmail` |
| Contract activation | `Contracts` through `/email/sendCustomEmail` |
| Contract status, dispatch and monthly report | `ContractsList` through `/email/sendCustomEmail` |
| Signed supply agreement PDF | `/resourcelibray/sendemail` |

No endpoint, send trigger, recipient list, inventory rule or account permission
is added. Samples only gain the layout on their existing acknowledgement;
this does not introduce sample-status emails. Events, password reset and
inventory diagnostic emails are outside this change.

Order receipts display the subtotal, delivery fee and total used by the saved
order rather than recalculating a separate email-only delivery tariff. Contract
reports preserve quantities, balances, completion and dispatch history. Order
photos stay inside the message before the shared footer; PDF attachment bytes,
filename and subject are preserved. Welcome retains its existing impact copy
and photographs, now arranged in a fluid two-by-two gallery. Historical impact
figures have not been refreshed as part of this presentation change.

## Implementation

`routes/customerEmailTemplate.js` reuses `renderCaribbeanEmailShell` from
`routes/broadcastEmailTemplate.js`. Do not create another header/footer copy.
Frontend transactional builders use escaped fragments from
`src/utils/customerEmailContent.ts`, with optional metadata:

```json
{
  "customerTemplate": {
    "version": "customer-v1",
    "heading": "Your order status has changed",
    "kicker": "Your order",
    "preheader": "Your order has been updated."
  }
}
```

Opt-in fragments cannot contain another HTML document. Existing callers without
metadata keep the original HTML transport unchanged. Metadata validation is not
HTML sanitization or authorization; all dynamic fields must still be escaped
by the application builder. Welcome, access acknowledgement and PDF have text
and HTML alternatives. The generic transactional route remains HTML-only.

## Deployment Order

The frontend workflow does not publish backend files. Do not publish the new
transactional frontend before the backend renderer is ready.

1. Back up the deployed files and keep the current frontend version available.
2. In the existing backend `routes/` folder, upload the new
   `customerEmailTemplate.js` from `docs/backend/Backend Str/Main/routes/`.
3. Ensure the existing `broadcastEmailTemplate.js` in that folder matches the
   repository version (v3 social-footer shell). It is a required dependency,
   even though it has not changed in this update. Keep the existing
   `internalEmailTemplate.js` and other route dependencies in place.
4. Upload the updated `emailRoutes.js` and `awsRoutes.js` from the same folder.
   No change to `docxProcessor.js` is needed for this customer migration.
5. Restart the existing backend and check startup logs for missing modules.
6. Confirm the four existing `/email/social/*.png` public assets are available,
   then publish the frontend with the existing manual workflow.
7. Using only authorized test accounts, check access acknowledgement, welcome,
   a small order, a sample request, a contract notification and a signed PDF.
   Check references, totals, photo placement, social links and PDF opening.
   Inspect at least desktop and mobile mail apps, including dark mode.

No npm packages, environment variables, Firebase rules, DNS changes or new AWS
services are required. Do not replace unrelated files. For rollback, restore
the previous frontend first and then the backed-up backend files; old frontend
HTML remains compatible with the updated backend. A rollback does not unsend
messages already sent.

## Local Verification

```powershell
node --test tests/customerEmails.test.cjs tests/sendCustomEmailBackend.test.cjs tests/internalNotifications.test.cjs tests/sampleRequests.test.cjs tests/orderDispatchPhotos.test.cjs
npx --no-install tsc --noEmit
```

Tests use fake mail/storage clients, not live sends. They check escaping,
legacy payload compatibility, a single shared shell, four social assets,
transaction values, status-specific feedback, photo placement, report history,
exact PDF bytes and unchanged internal builders. Mail-client dark-mode
rendering cannot be guaranteed by these automated checks.
