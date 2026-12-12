# Internal Email Standard v1

Internal notifications use the operational layout approved in
`docs/design/internal-email-template-preview.html`. They are separate from the
customer/broadcast email standard. The preview contains sample data only.

## Source And Layout

`docs/backend/Backend Str/Main/routes/internalEmailTemplate.js` is the shared
renderer. It returns HTML and plain text from category, title, summary, detail
rows, optional text sections and an action label. The action always points to
the existing authenticated portal; arbitrary URLs and raw HTML are not accepted.

- White, fluid layout, maximum 600px; 32px content insets, 22px on mobile.
- Small logo and internal-notification label, using Arial/Helvetica throughout.
- 24px direct title, 22px on narrow screens.
- A 3px horizontal bar immediately below the title: `#c9d3c0` with a 48px
  `#19462b` segment.
- Compact summary, labeled data rows, and optional text sections.
- One green action button and a minimal automated-notification footer.
- No social links, promotional claims, sample placeholders or unsubscribe links.

Text is escaped before HTML rendering, including visitor messages, customer
names, request references and coffee metadata. Plain-text alternatives remain
available. Sensitive account/authorization details must stay in the portal;
do not add credentials or private download links to this template.

## Applied Notifications

| Notification | Existing flow |
| --- | --- |
| New access request | Email/password and Google signup, including first Google login |
| New order pending approval | Staff notifications after the order is saved |
| New sample request | Staff notifications after the sample request is saved |
| Website contact message | Existing contact route; customer Reply-To is preserved |
| Contract/document request | Existing DOCX request flows, preserving attachments |

Staff notifications share the existing `/resourcelibray/sendalert` route. It
still accepts old `{ recipientEmail, alertMessage }` bodies; structured
`notification` and `subject` values are optional. No endpoint is added.
The spelling of the existing route is intentional and unchanged.

The old staff subjects, recipients, contact Reply-To, persistence order and
attachment filenames/bytes are retained. DOCX messages now have text and HTML
alternatives within their existing multipart attachment structure. They do not
need Nodemailer or another dependency.

Customer notifications are outside this internal standard. Their separate
migration is documented in `docs/customer-emails.md`; it uses the customer
social footer, not this operational layout. Broadcasts, Events and password
reset are unchanged by that migration. Inventory diagnostic test messages are
not business notifications and keep their existing plain-email route.

## Deploy This Update

This section describes the original internal migration. For the later customer
migration, follow `docs/customer-emails.md` as well: the current `awsRoutes.js`
also requires `customerEmailTemplate.js` and `broadcastEmailTemplate.js`.
The backend must be updated first because order/sample staff payloads use
structured data.

1. Back up the deployed files.
2. Upload `internalEmailTemplate.js` to the existing backend `routes/` folder.
3. Upload the updated `awsRoutes.js` and `docxProcessor.js` from the same local
   `docs/backend/Backend Str/Main/routes/` folder.
4. Restart the existing backend process.
5. Publish the frontend with the existing manual workflow.

No environment variables, Firebase rules, npm packages, buckets or AWS services
are added. Do not replace unrelated files. The logo uses the existing public
`/green_logo_icon.png` asset. No real sends or deployments are performed by tests.

## Verification

```powershell
node --test tests/internalNotifications.test.cjs tests/sampleRequests.test.cjs tests/sendCustomEmailBackend.test.cjs
npx --no-install tsc --noEmit
```

Tests fake SES, S3 and document generation. They verify escaped fields, legacy
payloads, both DOCX routes and decoded attachment bytes, preserved Reply-To,
unchanged internal-builder checksums and separate staff/customer sample destinations.
