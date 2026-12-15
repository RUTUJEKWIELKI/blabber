# incommon design system — light by default, full-width

> Status: implemented based on the owner's visual reference (a light,
> compact social-platform layout: left sidebar, central column, right
> rail). Without copying X/Twitter branding; the incommon identity
> (wordmark with a dot) remains. The previous direction, "warm paper /
> green / serif", has been replaced entirely.

## Direction

Clean white and very light gray surfaces, thin borders, radii of
8–16 px, extremely subtle shadows, compact sans typography, one blue
accent. No gradients, no glassmorphism, no decorative animations.
Hierarchy is created by font weights and spacing rhythm (4/8 px grid).

- Font: Inter Variable / Inter / system sans (`--font-sans` and
  `--font-display` are the same stack; serif removed from the UI). No
  font downloads from the network.
- Base text: 15 px / 400, lh 1.45; page headings 20–22 px / 650; section
  headings 17 px / 600; author name 15 px / 600; counters and helper text
  12–13 px; navigation 14–15 px / 500. No extrabold/black in the UI.
- Primary buttons: pill, semibold, no glow. Inputs: control radius
  10 px, focus in the accent color. Transitions on motion tokens
  (150/200/300 ms), `prefers-reduced-motion` and the in-app preference
  respected globally.

## Tokens

The single source of truth: `packages/ui/src/styles/globals.css` (`:root`,
`.dark`, `data-accent`/`data-contrast` variants, `@theme inline` for
Tailwind). `apps/web/src/index.css` does not define colors — it aliases
tokens to `v3-*` names and maps them to Astryx variables. Components use
only token classes (`bg-card`, `text-muted-foreground`, `border-border`,
`bg-primary`, etc.), not hex values.

### Colors (light / dark)

| Role | Light | Dark |
| --- | --- | --- |
| Page background (`background`) | `#F7F8FA` | `#15181D` |
| Surface (`surface`/`card`) | `#FFFFFF` | `#1D2128` |
| Elevated/popover (`surface-elevated`/`popover`) | `#FFFFFF` (+ shadow) | `#242A33` |
| Sidebar (`sidebar`) | `#F2F3F5` | `#191D23` |
| Hover (`surface-hover`/`muted`/`accent`) | `#F0F3F7` | `#242A33` |
| Text (`text-primary`/`foreground`) | `#101828` | `#F2F4F7` |
| Helper text (`text-secondary`/`text-muted`/`muted-foreground`) | `#5F6B7A` | `#A6B0BE` |
| Accent (`primary` / `primary-hover` / `primary-text`) | `#149BF3` / `#0788DB` / `#0B6FAE` | `#149BF3` / `#38AFF7` / `#38AFF7` |
| Success (`success` / `success-subtle`) | `#067647` / `#ECFDF3` | `#32D583` / `#0B2E1F` |
| Warning (`warning` / `warning-subtle`) | `#B54708` / `#FFFAEB` | `#FDB022` / `#332408` |
| Info (`info` / `info-subtle`) | `#0B6FAE` / `#EFF8FF` | `#38AFF7` / `#0B2A3F` |
| Error (`destructive` / `destructive-subtle`) | `#B42318` / `#FEF3F2` | `#F08A7A` / `#3A1712` |
| Light border (`border-light`) | `#F0F1F3` | `#232933` |
| Separator (`border`) | `#E8EAED` | `#2B313B` |
| Strong separator (`border-strong`, decorative) | `#D0D5DD` | `#3A424E` |
| Control boundary (`control-border`/`input`, AA) | `#667085` | `#A6B0BE` |
| Focus ring (`ring`) | `#0788DB` | `#38AFF7` |
| Scrim (`scrim`) | `rgb(16 24 40 / .48)` | `rgb(0 0 0 / .6)` |

Each status also has a `-foreground` (label on a full fill).
Contrast (tested): helper text ≥ 4.87:1 on every light surface; statuses
≥ 4.5:1 as text on a card, page background, and their own `subtle`, and
with `-foreground` on a full fill — in both themes.
White text on the `#149BF3` accent has approx. 3.0:1 — primary buttons use
semibold 15–17 px; this is a deliberate consequence of the reference color,
and accent text at body size goes through `primary-text` (≥ 4.5:1).
Shadows: `--shadow-card`, `--shadow-popover`, `--shadow-dialog`.

The light theme is the default; dark is an explicit option. A one-time
preference migration (`incommon:theme-redesign-version`) resets the saved
theme and accent to light + blue on first entry after the v2 redesign;
a later user choice (including dark/system) is respected.
The high-contrast variant (`data-contrast="high"`) strengthens text,
borders, statuses, and the accent to AA and wins over the accent variant.
Personalization: `data-accent` (`blue` default; the historical `green`
parsed to `blue`; `clay`/`ink` variants), `data-density`,
`data-text-size` (scales the root font-size), `data-reduce-motion`, custom
colors from personalization override tokens inline.

### Non-color scale

- **Typography**: `text-meta` 13/18, `text-body` 15/1.45, `text-section`
  17/24, `text-title` 22/28 (+ Tailwind `text-xs/sm/base/lg`);
  `--font-weight-heading` 650; `--leading-body` 1.45,
  `--leading-tight-ui` 1.35.
- **Spacing**: 4 px base (`--spacing`) + semantic `--space-inline` 8,
  `--space-stack` 12, `--space-card`/`--space-page` 16, `--space-section` 24.
- **Radii**: `--radius-control` 10 px (inputs/select), `--radius-panel`
  14 px (cards, alerts, toasts), `--radius-popover` 12 px (menus),
  `--radius-dialog` 16 px (modals/sheet), `--radius-bubble` 18 px (chat),
  `--radius-avatar` 50%, `--radius-pill` 999 px; the Tailwind scale
  `rounded-sm…4xl` computed from `--radius` 12 px.
- **Icons**: `--icon-xs/sm/md/lg/xl` = 12/14/16/20/24 px.
- **Motion**: `--duration-fast/normal/slow` = 150/200/300 ms,
  `--ease-standard`, `--ease-out`. Only transform/opacity/color.
- **Layers**: `--layer-sticky` 20, `nav` 30, `floating` 40, `fullscreen` 45,
  `call` 48, `overlay` 50, `popover` 60, `tooltip` 70, `toast` 90
  (mirrored in `packages/ui/src/lib/overlay.ts`; details:
  `docs/overlay-system.md`).
- **Breakpoints**: `xs` 480, `sm` 640, `md` 768, `lg` 1024, `xl` 1280,
  `2xl` 1536 px (`--breakpoint-*`).
- **Touch target/focus**: `--target-min` 44 px; `--focus-ring-width` 2 px,
  `--focus-ring-offset` 2 px (the input halo is a 3 px ring in `primary/15`).
- **Viewport**: `--app-height` = `100dvh` (fallback `100vh`),
  `--safe-top/right/bottom/left` = `env(safe-area-inset-*)`.

## Primitives (`packages/ui/src/components/`)

All on tokens, without hex values or `!important`, touch target ≥ 44 px
(the visual may be smaller, a pseudo-element completes the hit area):

- **Actions**: `Button` (default/outline/secondary/ghost/destructive/link;
  sizes xs–lg and icon*), `IconButton` (required `label` = accessible name).
- **Forms**: `Input`, `Textarea`, `Select` (native — OS picker, no
  clipping), `InputGroup`, `Label`, `Checkbox`, `RadioGroup` +
  `RadioGroupItem`, `Switch`. Inputs 16 px on mobile (no iOS auto-zoom),
  15 px from `md`; `aria-invalid` = border + `destructive` ring.
- **Content**: `Card` (+Header/Title/Description/Content/Footer/Action),
  `Badge` (default/secondary/outline/success/warning/info/destructive),
  `Avatar` (xs–xl, Image/Fallback), `Alert` (statuses; error
  `role="alert"`, the rest `role="status"`), `Empty`
  (+Header/Media/Title/Description/Content), `Skeleton` (decorative,
  `aria-hidden`), `Bubble`, `Message`, `Marker`, `Attachment`.
- **Navigation/overlay**: `Tabs` (the list scrolls within itself, the
  active tab = an accent underline), `DropdownMenu`, `Tooltip`,
  `ModalOverlay`/`AnchoredOverlay` (portal + scrim + safe-area, see
  `docs/overlay-system.md`), `Toaster` (status icons in token colors,
  44 px actions).

New screens compose these primitives instead of rewriting classes; a
missing variant is added to the primitive, not as a page-level override.

## Layout (full-width)

The shell fills the viewport (`min-h-dvh`, no page-width cap): `md` — a
72 px icon rail + a `minmax(0,1fr)` column; `lg` — sidebar
`clamp(240px,17vw,320px)`; `xl` — additionally a right rail
`clamp(300px,23vw,420px)`. Page content may have its own measure cap
(`--v3-measure` 820 px) inside the column. Mobile (< `md`): bottom
navigation with safe-area, content at full width.

## Responsiveness and reflow (global rules)

- No horizontal page scroll: `overflow-x: clip` on `html`/`body`
  (does not create a scroll container, sticky works), `min-w-0` in
  primitives, media/`pre` with `max-width: 100%`, `pre` scrolls within itself.
- Long strings/URLs: `overflow-wrap: break-word` inherited from `body`,
  links and `code` break `anywhere`, headings hyphenate (lang on roots).
- Full-screen heights via `dvh` (`--app-height`), fixed chrome offset by
  `--safe-*` tokens; overlays cap at `100dvw` minus padding.
- Zoom/reflow: layout in rem, `text-size-adjust: 100%`, the text-size
  preference scales the root; targets ≥ 44 px also when zoomed in.
- Motion: `prefers-reduced-motion` and `data-reduce-motion` zero out
  animations and transitions globally; focus-visible has a 2 px fallback
  in `ring` (in forced-colors: `Highlight`).

## Verification

Token and primitive tests: `apps/web/src/test/design-system.test.ts`
(palette, statuses, and contrasts in both themes, non-color scale, 44 px
targets, accessible names). Hardcoded/i18n audit:
`node scripts/check-i18n.mjs`. Pixel fidelity requires a live render — to
check manually: home, profile, messages, notifications, explore, settings,
admin, auth, landing in the light and dark themes and at 1920×1080,
1440×900, 1366×768, 768×1024, and 390×844, including the new primitives
(select/switch/radio/tabs/badge/alert/avatar) and menus after changing the
item height to 44 px.
