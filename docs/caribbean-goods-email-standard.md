# Caribbean Goods Email Standard v3

This standard is shared by broadcasts and the migrated customer welcome,
access-request acknowledgement, order, sample-request and contract emails.
New event participation confirmations and updates also use this shell. Existing
event publication/reminder emails and password reset are not migrated. Internal staff notifications use
their separate operational standard. See `docs/customer-emails.md` for the
customer scope, verification and deployment order.

## Source of Truth

`docs/backend/Backend Str/Main/routes/broadcastEmailTemplate.js` exports:

- `renderCaribbeanEmailShell`: reusable identity, layout and footer around a
  trusted, escaped server-generated body.
- `renderBroadcastEmail`: approved structured content blocks rendered into the
  shell, with a matching plain-text alternative.
- `normalizeContent`: field limits, allowed block types, URL and image policies.

There is no independent frontend copy of the identity header or social footer.
For broadcasts, the server generates both the preview and send content. Sent
jobs retain their generated HTML, text and template version, so changing this
renderer cannot alter existing sends.

`customerEmailTemplate.js` adapts the existing welcome, access acknowledgement,
signed PDF and opt-in transactional sends to the same shell. Transactional
builders compose escaped content fragments using
`src/utils/customerEmailContent.ts`; the backend adds the shell exactly once.
The existing `/email/sendCustomEmail` accepts optional `customerTemplate`
metadata with version `customer-v1`, heading, category and inbox snippet.
Without that metadata, legacy HTML is sent unchanged. This metadata is a
formatting contract, not an authorization check or a general HTML sanitizer.
Only the application builders should supply these fragments.

## Structure

1. Subject: concise, single-line, maximum 200 characters.
2. Automatic inbox preview text: first paragraph/list or heading, trimmed to 160
   characters and hidden in the message body. Old saved explicit snippets are
   still honored; the composer no longer asks for one.
3. Identity header: existing green logo, Caribbean Goods wordmark, short origin line.
4. Category line: community announcement, service update or coffee update.
5. Main heading: one clear title, maximum 120 characters.
6. Message body: short paragraphs, section headings, lists, images and action buttons.
7. Horizontal sage/green divider, followed by a centered footer: team signature,
   social profiles, website, public contact email and current-year copyright.

Prefer one primary action with a literal label such as "View available coffees".
Keep the important update before supporting details. Do not depend on images to
convey essential information; images require meaningful alternative descriptions.
Do not claim that a recipient opted in unless consent is actually recorded.

## Visual Tokens

| Element | Standard |
| --- | --- |
| Content width | 600 px maximum, fluid on smaller viewports |
| Main content horizontal padding | 36 px desktop, 22 px mobile |
| Primary brand color | `#19462b` |
| Footer divider | 4 px horizontal bar, `#c9d3c0`, with a 64 px brand-green segment |
| Header, outer and footer background | `#ffffff`; no tinted panels |
| Message surface | `#ffffff` |
| Body text | Neutral `#343a37`; headings `#202523` |
| Secondary/category text | Neutral `#737b76` |
| Body font | Arial, Helvetica, sans-serif, 16 px, line-height 1.75 |
| Main heading | Georgia/Times New Roman, 34 px; 28 px on narrow screens |
| Brand wordmark | Arial/Helvetica bold, 20 px; 18 px on narrow screens |
| Section heading | 20 px, neutral charcoal |
| Primary button | Brand green background, white bold label, 4 px radius |

The message is unboxed on a continuous white surface. The horizontal bar before
the footer is the only framing accent; do not restore the lateral stripe or
the older segmented header rule.
Green is reserved for the logo, accent, links and action buttons, not the body
text or large backgrounds. Content insets are 36 px desktop, 22 px mobile.

Use presentation tables and inline CSS rather than app-style layout or external
stylesheets. The shell includes a fixed-width Outlook fallback and natural word
wrapping. Do not load website fonts, scripts, forms or trackers into these emails.
The public logo must remain available at the website's `/green_logo_icon.png`.

## Social Footer

Use the approved centered footer from `docs/design/email-template-preview.html`.
Social icons are 64x64 PNG files displayed at 28x28, with 8px link padding and
48px table cells. Keep the row centered and the surrounding surface white.
Use the existing public brand profiles, not invented social handles:

- Instagram: `https://www.instagram.com/caribbeangoods/`
- Facebook: `https://www.facebook.com/caribbeangoodsuk`
- LinkedIn: `https://www.linkedin.com/company/caribbean-goods-ltd/`
- YouTube: `https://www.youtube.com/@caribbeangoods8639`

Assets live in `public/email/social/` and are published with the frontend at
`https://www.caribbeangoods.co.uk/email/social/{name}.png`. Publish these files
before enabling the new renderer on the backend. Do not send local paths,
embedded SVG, browser icon components, or data URLs in the real email.
Each image has its network name as alternative text. Broadcast plain text
includes the same four profile URLs. The footer year is generated in UTC and,
for saved broadcasts, frozen with the rest of the rendered message.
Do not add subscription claims or a nonfunctional unsubscribe link.

## Color Scheme

Both color-scheme metadata values are `light only` to preserve the white
composition in clients that honor it. Gmail documents this opt-out for Google
accounts in its mobile apps; non-Google accounts and other clients can still
recolor content. Neutral colors limit tinted-panel artifacts when they do.
Do not promise identical rendering across mail apps or force colors with
gradient, blend-mode, or invisible-image hacks. Width media queries are an
enhancement; critical dimensions and styles remain inline.
Reference: [Gmail CSS and dark-theme support](https://developers.google.com/workspace/gmail/design/css#dark-theme).

## Safe Rendering and Future Migration

User-entered text is escaped. Block URLs must use HTTPS and cannot contain URL
credentials. Images are limited to approved public Caribbean Goods hosts and
folders. Only trusted renderers may supply `bodyHTML` to the reusable shell;
never pass raw pasted HTML or editor input into it.

Migrate one existing email type at a time. Preserve its recipients, endpoint,
business behavior and message-specific data; replace its presentation and
retain any plain-text alternative. Welcome, access acknowledgement and signed
PDF now include HTML and text; the legacy custom-email transactions still use
their existing HTML-only transport. Check a real test email in the clients used by
the company before updating the next type. Email clients can still render some
details differently; the browser preview is not a universal compatibility test.

Increment `templateVersion` when intentionally changing the standard. Direct
broadcast confirmation compares a fingerprint including rendered HTML and text,
template version and resolved recipients. A changed layout requires a refreshed
preview and confirmation. Older clients' test-based approval remains unchanged.
Existing jobs remain frozen at their original content and version.
