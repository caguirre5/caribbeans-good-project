# Project Conventions

## Admin Interface

- Before changing admin UI, read `docs/admin-ui-standard.md`.
- `src/pages/Portal/AdminSection/EventsManager.tsx` is the visual reference for
  admin forms, controls, spacing, buttons, and states. Preserve that language.
- Reuse `src/styles/admin-forms.css` through its opt-in classes for new or
  requested form updates. Feature styles should handle layout, not invent a
  different control theme.
- Inputs are 40px high with 8px corners, white backgrounds, gray borders,
  14px text, and 12px semibold labels. Primary buttons use `#044421` and
  `#06603a` on hover. Icon-only buttons are 36px with accessible names and titles.
- Main form surfaces and dialogs may use the existing Events 12px radius.
  Avoid decorative nested cards; use section dividers within forms.
- Do not change sending, audiences, permissions, stock, or backend routes as
  part of visual work. Do not restyle unrelated screens automatically.

## Email Layout

- Email design is separate from admin controls. Read
  `docs/caribbean-goods-email-standard.md` before changing email templates.
- For internal staff notifications, also read `docs/internal-email-standard.md`;
  do not apply the customer/social footer to operational notices.
- Keep the server-rendered email layout and editor UI independent; do not
  apply the email or public loader palette to admin inputs and buttons.
- Do not migrate existing email templates unless requested.
- UI verification must not send real emails, publish content, or deploy.
