# Public website performance

These changes affect public page loading, not order processing, email endpoints,
inventory, Firebase rules, DNS or AWS infrastructure. Deployment remains manual.

## What Changed

- Home stays eager; other pages, portal and PDF viewer load through React.lazy.
- Public content renders while Firebase initializes. AuthReady still prevents
  mounting the portal until initial authentication completes. Existing role and
  active-account checks remain in ProtectedRoutes.
- The old Home intro was replaced by the shared loading screen with a requested
  minimum visible time of one second on initial visits/reloads only. Internal
  public navigation retains the current page with a thin progress bar while the
  next lazy route loads, without an artificial delay. Below-fold images use
  native lazy loading.
- Public photos have WebP width variants and explicit dimensions. Header and
  partner artwork use lossless WebP. Original source assets remain untouched.
- The newsletter iframe, map and footer carousel defer work until near the view.
- Carousel rotation and videos pause outside the viewport or in a hidden page.
  Reduced-motion users see video controls instead of automatic playback.
- About and Ethos use full-duration 720p H.264 derivatives with fast-start
  metadata, posters and no audio track, matching their existing muted playback.
- Poppins uses WOFF2 with font-display: swap. Font definitions are centralized;
  Kingthings retains its original TTF and license, with a corrected global URL.
- A route error boundary offers a reload if a lazy page cannot be loaded.

## Verification

```powershell
node --test tests/*.test.cjs
npm run build
node scripts/check-frontend-deployment.mjs output
```

The manual publishing workflow also runs the focused public performance tests.
The shared coffee loader uses the light SVG build of lottie-web, loaded separately
only when a loading indicator approaches the viewport. No backend packages were
added. Generated media are checked in, so CI does not need image/video tools to
build the site.

## Shared Loader

`src/components/Loader.tsx` displays the supplied Coffee Beans animation with the
same deep-green background (#19462b) and light, high-contrast beans across the site.
Full-screen loaders feature the Caribbean Goods wordmark in the site's Kingthings
typeface, with ivory, sage and soft-gold accents. Animation fills are recolored on
a cloned instance; the supplied JSON, geometry and timing remain unchanged. Use
`variant="screen"` only for the initial page overlay, the default section variant
for data panels, or `variant="inline"` inside pending action buttons. Existing
business logic, button disabling and upload progress bars are preserved.

The initial page uses an overlay that remains visible for at least 1000 ms, as
requested. Slow initial loads keep it visible
until they actually finish, without adding an extra second afterwards. Section
and action loaders do not delay saving or sending operations. The animation pauses
offscreen, in hidden pages and for reduced-motion
preferences. Instances are destroyed on unmount, and a static four-bean fallback
remains visible if the renderer cannot load. Native select options retain text
labels because they cannot contain animated components. `tests/loader.test.cjs`
covers accessibility, lifecycle, lazy loading, motion and failure behavior.

The full-screen surface uses Framer Motion and a CSS circle in viewport units,
so it remains circular on wide and tall screens. Initial visits and browser
reloads start fully covered without an entrance animation, then contract to the
center on exit. Covered content remains inert until the exit completes. Reduced
motion uses a short fade. No extra animation dependency was added. The minimum
visible second is followed by the exit transition, rather than an abrupt removal.

After this first exit, the overlay cannot reopen within the same document.
Public menu links, footer legal links and public navigation buttons use React
transitions to keep the existing page visible while a lazy route loads. A thin,
indeterminate bar below the header indicates pending navigation; reduced motion
uses a static bar. Internal links preserve modified clicks and opening new tabs,
without inadvertently reloading the document. Section and action indicators
remain independent of navigation and do not add delays. Focused navigation tests
are in `tests/siteNavigation.test.cjs`.

## Rebuilding Media (Optional)

Only rerun these commands when source media changes. This is not a deployment
step. Use sharp 0.35-compatible tooling for images and Python fonttools[woff]
plus imageio-ffmpeg for fonts/videos in a local development tools environment.

```powershell
# If sharp is installed in a separate tools directory, supply its module path.
$env:SHARP_MODULE = 'C:\path\to\sharp\dist\index.cjs'
node scripts/generate-public-images.mjs
python scripts/generate-public-media.py
```

The original About video must be available locally under the existing ignored
source video path; do not commit that large original. Both scripts preserve
originals and write derivatives. The image module is generated, not hand-edited.

## Measuring Build Weight

```powershell
npm run build -- --manifest
node scripts/measure-frontend.mjs tmp/performance-current.json
# Rebuild normally before publishing; the measurement manifest is not needed.
npm run build
```

This measures entry JavaScript, its static imports, and associated CSS. It does
not measure all route downloads or browser Core Web Vitals. Media savings depend
on viewport width and pixel density; all responsive variants are not downloaded
at once. Gzip/Brotli values are local compression comparisons, not network traces.

## Map Base Layer

The former CARTO endpoint returned tiles marked "API KEY REQUIRED". Contact,
farm details, farm creation and the coordinate-picker component now share
`MapBaseLayer.tsx`, which uses the standard OpenStreetMap HTTPS tile endpoint.
Markers, coordinates and map interactions are unchanged; NASA satellite layers
are independent and remain untouched. No backend change, API key or subscription
was added.

Farm detail maps initially show Guatemala, then focus their valid coordinates
once the map is ready and visible: a 500 ms pause followed by a 1.8-second
Leaflet flight. Multiple points share a padded frame capped at zoom 12; a single
point centers at zoom 12. Reduced-motion users get an unanimated fit instead.
Pointer, wheel, keyboard or drag interaction cancels the automatic focus. Timers
and observers are released on unmount, and hidden tabs do not start a flight.
Maps without valid coordinates retain the country view and omit the satellite
panels that require a center. This behavior has focused tests in
`tests/farmMapFocus.test.cjs`; they have not been run for this change.

The layer preserves visible attribution, browser-managed caching and an
origin-only cross-site Referer. It loads tiles when the view settles, with a
small buffer and a maximum zoom of 19. Do not add bulk downloads, offline map
features or tile preloading. This community service is best-effort and subject
to its usage policy: https://operations.osmfoundation.org/policies/tiles/.
For high traffic or guaranteed availability, use a suitable dedicated provider.

The map-provider change has not been tested in a browser or against live tiles.
Measuring Lighthouse/Core Web Vitals remains separate follow-up work. No real
orders, emails or form submissions were used for testing.
