# Overlay system (menus, popovers, dialogs, sheets)

## Root cause of the clipped share menu

The share dialog used to render **inside the post card** as
`fixed inset-0 z-50`. Feed cards carry `content-visibility: auto`
(`post-feed.tsx`), which implies layout, style **and paint
containment**:

- a `fixed` descendant is contained by — and clipped to — the card
  box instead of the viewport;
- its `z-index` only competes inside the card's stacking context, so
  later post cards painted over it ("behind other posts");
- `max-h-[92dvh]` inside a ~200px card produced a pointless inner
  scrollbar.

Read cards additionally get `opacity: 0.92` (another stacking
context), the profile header card is `overflow-hidden`, the message
menu/reaction picker were `absolute bottom-full` inside the
scrollable thread, and the profile hover card was `absolute` inside
the post card. **No z-index value fixes containment — overlays must
leave the card via a portal.**

## Primitives (`packages/ui`)

- `src/lib/overlay.ts` — pure positioning (`computeOverlayPosition`:
  flip top/bottom/left/right, shift on the cross axis, viewport
  padding 10px, `maxHeight`/`maxWidth` caps), the layer scale, and
  `getOverlayContainer()`.
- `src/components/overlay.tsx`
  - `OverlayPortal` — portal to `<body>`, or into the native
    fullscreen element while fullscreen is active (a body portal is
    not painted in native fullscreen). Existing dialogs wrap their
    markup in it without changing focus behaviour.
  - `AnchoredOverlay` — fixed-position popover/menu/picker anchored
    to an element or a point (context menus). Repositions on
    scroll (capture, any scroll container), resize and
    `visualViewport` changes; `ResizeObserver` follows content size.
    Outside pointer-down (mouse + touch) and Escape are coordinated
    through a shared stack: nested overlays close top-first, a press
    inside a parent keeps the parent open, trigger clicks toggle
    instead of counting as "outside". Arrow/Home/End keys move over
    `[data-overlay-item]`; Tab dismisses without stealing focus;
    focus is restored to the anchor on close. `matchAnchorWidth`
    for suggestion lists and composer panels.
  - `ModalOverlay` — portal backdrop + dialog, bottom sheet on small
    screens (`sheet`), focus trap, scroll lock, focus restore.
  - `registerOverlay` — `useModal` dialogs register in the same
    stack, so Escape closes exactly one surface: the topmost.
- Base UI dropdown menus and tooltips (`dropdown-menu.tsx`,
  `tooltip.tsx`) keep their primitives but now portal into the
  fullscreen-aware container, use `positionMethod="fixed"`,
  `collisionPadding=10` and flip/shift collision avoidance.

## Layer scale

Defined as `--layer-*` in `packages/ui/src/styles/globals.css`,
mirrored by `LAYERS` in `lib/overlay.ts`. These are the only
z-index values floating surfaces may use (`z-(--layer-…)`):

| Layer | Value | Used by |
| --- | --- | --- |
| `--layer-sticky` | 20 | sticky in-page bars (feed/profile tabs, mobile header) |
| `--layer-nav` | 30 | bottom bar / sidebar rail, landing header |
| `--layer-floating` | 40 | mini-chat, feedback button, tour |
| `--layer-fullscreen` | 45 | fullscreen fallback overlay (below menus opened inside it) |
| `--layer-call` | 48 | call overlay |
| `--layer-overlay` | 50 | modal dialogs; anchored overlays add `depth × 2` |
| `--layer-popover` | 60 | Base UI dropdown menus |
| `--layer-tooltip` | 70 | tooltips |
| `--layer-toast` | 90 | toasts, PWA update banner |

Anchored/modal overlays add their stack depth, so a nested overlay
always paints above its parent without inventing bigger numbers.
Native fullscreen is in the browser top layer regardless; the
fullscreen *element itself* is never portalled (it must not remount —
see `fullscreen-overlay.tsx`), and neither is the call overlay,
which can become the fullscreen element.

## What uses it

- **Share**: compact 320px anchored popover (bottom sheet on
  phones) — copy link with inline feedback/clipboard fallback,
  send-in-a-message, native share when supported, Facebook / X /
  Telegram / WhatsApp / LinkedIn / Email, collapsed embed section
  (public content only). Non-public posts/profiles share the in-app
  URL with a privacy note instead of the public `/s/…` embed URL.
- Post actions + repost/quote menus, theme menu: Base UI dropdown.
- Message menu, reaction picker, profile hover card, mention/
  hashtag suggestions, chat composer panels (stickers, GIF, poll,
  schedule, disappearing): `AnchoredOverlay`.
- Dialogs/modals (post extras, forward, create group/channel,
  stories viewer, command palette, feedback, media lightbox, shell
  mobile-more/shortcuts): `OverlayPortal` + layer scale.
- Selects use the custom `Select` (`packages/ui/src/components/
  select.tsx`) on `AnchoredOverlay`: the native dropdown ignored
  the app theme (light list in dark mode) and painted outside the
  layer scale. It portals like every overlay, registers in the
  stack (above the modal it was opened from, Escape closes only
  the list), follows light/dark via popover tokens, and supports
  arrows/Home/End/typeahead. No native `<select>` remains in the
  app UI (guarded by `layers-select.test.tsx`). Date/time inputs
  keep the browser's own picker.

## Rules for new overlays

1. Never render a floating surface inline inside a card/list item.
   Use `AnchoredOverlay`, `ModalOverlay`, Base UI menu/tooltip, or
   at minimum wrap in `OverlayPortal`.
2. z-index only from the scale above.
3. Mark menu/popover rows with `data-overlay-item` for keyboard
   navigation; `data-overlay-autofocus` picks the initial focus.
4. Anchored width must fit `100vw − 20px`; long content scrolls
   inside the capped `maxHeight`, never the page.

5. Sticky in-page bars use `z-(--layer-sticky)` (never a numeric
   `z-20`): they always paint below nav, floating chrome and every
   modal/overlay.
6. Modal panels are flex columns capped at
   `max-h-[calc(100dvh-2rem)]` (`sm:max-h-[92dvh]`): header and
   footer actions stay visible, only the body region scrolls
   (`min-h-0 flex-1 overflow-y-auto`). `SimpleDialog` takes a
   `footer` for primary actions (e.g. story editor: add
   photo/video + publish).
