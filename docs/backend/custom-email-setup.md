# Order photos: existing bucket and HTML email

## Final deployment

Upload ONLY Main/routes/s3Routes.js to the matching routes folder on the server and restart the existing backend using its normal process manager. Publish the updated frontend and reload the page.

No npm install, extra module, Node upgrade, new Firestore rule, IAM change, private bucket or new environment variable is required by this implementation. The local package manifests have also been cleaned of Sharp, Nodemailer and jpeg-js; deploying those manifests is not required to try the new routes.

The existing caribbeangoods-content-s3 bucket is used, under OrderPhotos/. The newly-created private bucket is not used, changed, or deleted. PRIVATE_MEDIA_BUCKET is no longer read.

## Only two new routes

- PUT /s3/uploadOrderPhoto: {photoId, fileName, fileContent, contentType}; returns {fileKey, s3Url}.
- DELETE /s3/deleteOrderPhoto: {fileKey}; deletes only an OrderPhotos UUID JPG key.

Both routes require a Firebase bearer token and an active existing staff account (admin, owner or developer). They reuse the already-installed AWS SDK, Firebase Admin and UUID packages. All original team photo, contract deletion and email routes remain unchanged.

The browser prepares JPG/PNG/WebP as a JPEG at most 1600 pixels and 2 MiB, removing original metadata through canvas. The upload route bounds the size and checks the JPEG signature, but does NOT decode or re-encode on the server. It does not install an image-processing library.

## Email

The frontend includes the uploaded URL as an img in the HTML sent to the ORIGINAL /email/sendCustomEmail endpoint with its existing {recipientEmail, subject, html} payload. There are no attachments, signed-link expiry, photo-email endpoint, or new SES permissions for this flow. Email clients may block remote images.

URLs inherit the existing bucket/object access policy. No permissions are changed automatically. If the bucket only grants public reads to selected folders, OrderPhotos will need the appropriate access before remote images display. Anyone who has an accessible public image link can view it; UI visibility is not a private storage guarantee.

## Order panels

Photo references are stored in preparationPhotos on the existing order document, together with the active photo/cycle reference and status update. Customers keep their existing order-read permissions. No history subcollection or media registry is used.

Admins can view history and enlarge photos in a modal. Customers see the current photo in My Orders while status is handoff (Ready for pickup / On the way). The modal supports Escape, keyboard focus and mobile layouts. There is no separate download requirement.

Reversing an order clears its active reference without deleting any photo. Completed orders retain admin evidence but do not show the customer photo. A new dispatch does not reuse previous evidence automatically. The delete API is provided for future use and is NOT called automatically on status changes.

## Verification

Tests load the actual s3Routes.js and original email handlers with isolated services. Browser tests cover upload, saved order metadata/history, HTML email, optional photo/email, failed upload, failed notification and admin/customer modal previews at desktop/mobile sizes. The backend routes are also checked using Node 18.19.1. Production upload and received email still need verification after deployment.
