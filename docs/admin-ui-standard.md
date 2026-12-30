# Admin UI Standard

## Reference And Scope

The Events section (`src/pages/Portal/AdminSection/EventsManager.tsx`) is the
visual reference for admin forms. This standard covers admin controls, not the
public website, loading screen, or generated email templates.

Reusable styles live in `src/styles/admin-forms.css`. They are opt-in: add
`admin-form` to the intended form container. Broadcasts is the first consumer.
The Events create/edit form and participation controls also opt in. The event
list, existing mail dialogs and unrelated screens retain their current styles.

## Controls

| Element | Standard |
| --- | --- |
| Typeface | Inherit the portal font; do not introduce a different form font |
| Body and input text | 14px, 20px line height, gray-900 (`#111827`) |
| Labels | 12px semibold, 16px line height, gray-700 (`#374151`) |
| Section headings | 16px semibold, 24px line height |
| Muted text | 12px, gray-500 (`#6b7280`) |
| Inputs and selects | 40px high, white, 1px gray-300 (`#d1d5db`) border |
| Control corners | 8px |
| Input horizontal padding | 12px |
| Textareas | Minimum 90px high, 12px horizontal and 8px vertical padding |
| Label-to-control spacing | 4px |
| Focus | 2px `#044421` ring at 25%; border at 40% |
| Primary action | `#044421`, white text; hover `#06603a` |
| Secondary action | White, gray-300 border, gray-700 text; hover gray-50 |
| Command buttons | Minimum 40px high, 16px horizontal padding |
| Icon-only buttons | Fixed 36px square, centered icon, gray-200 border |
| Destructive action | Red-600; hover red-50 with red-200 border |
| Disabled buttons | Gray-100 background, gray-400 text, gray-200 border |
| Checkbox and radio | 16px; primary green accent |

Use the existing icon library. Give icon-only buttons an accessible name and
a descriptive hover title. Use icons for tools, toggles for binary settings,
and selects or segmented controls for option sets.

## Layout And States

- Form field grids use 12px gaps; toolbars use 8px gaps.
- Main form surfaces use white, gray-200 borders, subtle shadows, and 16px
  padding. Their 12px radius follows the existing Events surface.
- Dialogs also follow Events: white, gray-200 border, 12px corners, neutral
  dark backdrop, constrained height, and scrollable content.
- Sections inside a form use headings and dividers, not nested decorative
  cards. Recipient lists and email previews can be framed tools.
- Error notices use red-50, red-200 borders, and red-700 text; success notices
  use green-50, green-200 borders, and green-800 text. Use 8px corners.
- Preserve visible keyboard focus, associated labels, disabled states,
  dialog dismissal, and keyboard navigation when changing styles.
- Controls must not shift dimensions between selected or disabled states.
  Allow command labels to wrap on small screens without clipping text.
- Respect reduced-motion preferences for transitions.

## Reuse

### Event Form Organization

Keep a single continuous create/edit form, not a wizard or nested cards. Its
sections follow Event details, Date & location, Participation, and Publication,
with neutral dividers and one primary save/create action at the bottom. Preserve
the existing list and publication workflow below the form.

Keep the cover, gallery and optional video link in Event details. Only show
itinerary and retrospective fields for Origin Trips. The Origin Trips admin
view reuses the event editor rather than maintaining a second form. Trip
registration mode is fixed; visibility in Events is a separate checkbox.

Every date input has its own visible, associated label. Optional fields are
marked in the label; time-zone metadata is separate from the label. Use the
existing selected-state segmented controls for all-day/timed and checkboxes for
pinning/open participation. Only applicable participation settings are shown.
Do not repeat draft/publication advice in several places or introduce another
control palette. Display validation beside the relevant fields and preserve
the existing save, confirmation and recovery handlers.

`AdminFieldLabel` adds an associated label and an optional information icon.
Use help sparingly for non-obvious business semantics, not obvious fields such
as title, description, location or image selection. In Events, keep it only for
participation mode, registration confirmation, total places and closing deadline.
Help opens only on click/tap or keyboard activation (Enter/Space), never hover or
focus alone. Do not add a native title tooltip to these click-only controls.
Support toggling, Escape, outside dismissal, keyboard access and small screens
without altering form values. Keep the button outside the actual label.

Import the shared stylesheet before feature-specific layout styles:

```tsx
import '../../../styles/admin-forms.css';
import './FeatureManager.css';

<section className="admin-form admin-form-surface">
  <label>
    Subject
    <input value={subject} onChange={onChange} />
  </label>
  <button type="button" className="admin-primary-button">Save draft</button>
</section>
```

`admin-primary-button` marks primary commands; `admin-danger-button` marks
destructive actions. Secondary buttons use the default shared style.
`aria-current="page"` and `aria-pressed="true"` give selected controls the
same primary green as Events.

Keep feature CSS focused on layout and responsive behavior. Do not override
the shared input sizes, button colors, focus treatment, or typography with a
new feature palette. Do not refactor existing Tailwind forms merely to adopt
this stylesheet; migrate a screen when that screen is explicitly in scope.
Intentional standard changes should update Events, shared styles, this guide,
and the style regression tests together.

## Email And Behavior Boundaries

The email standard is documented separately in
`docs/caribbean-goods-email-standard.md`. Its `#19462b` brand green, heading
font, and email spacing belong to the generated email and preview iframe,
not the admin editor controls.

Visual changes must preserve form handlers, validation, recipients,
permissions, sending safeguards, and backend contracts. Do not send real mail
or deploy changes just to verify form appearance.
