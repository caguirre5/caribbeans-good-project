# Replaced implementation

The private-media /s3/media implementation has been removed from the order-photo flow.
Do not install Sharp, Nodemailer or jpeg-js. Do not configure a new bucket for this version.

See [the final setup](custom-email-setup.md): only uploadOrderPhoto and deleteOrderPhoto,
using the existing bucket's OrderPhotos folder, the original HTML email route,
and direct image previews in an admin/customer modal.

Existing objects or records created by older attempts are not migrated or deleted.
