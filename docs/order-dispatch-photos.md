# Optional order photos

Backend integration is pending. Photos are disabled by default (`VITE_ORDER_PHOTOS_ENABLED` must be explicitly `true`). No production configuration, order, AWS resource or email was changed.

## Two new media routes only

The current implementation replaces the earlier five-route/direct-S3-upload proposal. Use [the current two-route snippet](backend/media-routes.snippet.cjs) and [setup guide](backend/private-media-setup.md), not the old endpoints.

- `POST /s3/media` uploads and validates an image in one request; `{mediaId}` renews access to an existing private image using the SAME route.
- `DELETE /s3/media/:id` deletes unlinked managed images, not historical order photos.
- History is read directly from `orders/{id}/dispatchPhotos` with a staff-only read rule. Only the backend writes it. The private registry `mediaFiles` remains inaccessible to browsers.
- No-photo email still uses `/email/sendCustomEmail` unchanged. Photo email and its retry use the NEW `/email/sendCustomEmailWithPhoto` in the actual [backend emailRoutes.js](<backend/Backend Str/Main/routes/emailRoutes.js>); deploy it with [its requirements](backend/custom-email-setup.md) before enabling photos. The obsolete replacement snippet must not be installed.

## Order lifecycle

- Add one optional photo when changing to `handoff` (Ready for pickup / On the way). No new order statuses are introduced.
- Without a photo, the existing email payload `{recipientEmail, subject, html}` and its HTML are unchanged. The feature flag off means no media API is called.
- Browser input accepts JPG/PNG/WebP up to 12 MiB and prepares JPEG up to 1600px/2 MiB. The backend MUST independently decode/validate and re-encode it; do not trust a filename or declared MIME type.
- Upload first, then execute the EXISTING order/inventory transition, then optionally send the notification. A failed upload leaves status/stock unchanged; remove the photo to continue without it.
- An upload that succeeds before a status failure stays in preparation history. Only the order's `activeDispatchPhotoId`/`dispatchCycleId` mark it as the current dispatch, not upload alone.
- `handoff -> completed` preserves the current photo/cycle; it does not automatically attach that photo to the completion email.
- Returning to pending/processing/cancelled clears the active pointers, not history or stored files.
- A later dispatch never automatically reuses/attaches an old photo. Select a new photo explicitly.
- No photo deletion UI is provided on orders. General DELETE rejects protected order photos even if an order was reversed/deleted. Define retention separately.
- A failed photo notification can be retried independently without repeating inventory/status/contract work, once the new photo email endpoint is deployed. SES timeouts or uncertainty after acceptance remain unknown/sending and require inspection before retrying.

## Verification

Application/unit tests cover legacy no-photo behavior, all status combinations, optional notifications, upload/email failures and service authorization. The browser fixture uses in-memory Firebase/inventory/HTTP services and checks desktop/mobile layout, private preview, email-only retry, completion, reversal and re-dispatch. It does NOT validate live AWS deployment or actual inbox attachments.

Run `node --test tests/orderDispatchPhotos.test.cjs tests/privateMedia.test.cjs tests/privateMediaBackend.test.cjs`. For the browser fixture run `node tests/orderDispatchPhotos.browser.cjs` with Playwright installed or set `PLAYWRIGHT_MODULE` to the bundled package path. The rules emulator uses `firebase.rules-test.json` and only project `demo-caribbean-rules`.
