# RC1 visual audit — responsiveness and contrast (static)

A static audit of CSS/Tailwind code in `apps/web/src/**` (no live render),
for resolutions 360×800, 390×844, 768×1024, 1366×768, 1920×1080,
light/dark theme, 6 languages (long German words), text size L
(112.5%). Visual/a11y fixes only — no logic changes, no new
i18n keys, no touching dictionaries, the admin page, the
admin-monitoring component, `e2e/`, `scripts/`, `packages/`.

Legend: **[static]** = fixed in code, does not require a render to
confirm correctness. **[render]** = fixed statically, but the visual
effect needs confirming in the browser (layout, density, animations).

## Contrast — base tokens (packages/ui, read-only)

The base tokens pass WCAG AA and **required no changes** (Design v3
identity preserved; `packages/` outside this package's scope):

| Pair | Light | Dark |
| --- | --- | --- |
| foreground / background | 14.36:1 | 16.12:1 |
| muted-foreground / background | 5.57:1 | 9.94:1 |
| muted-foreground / card | 6.07:1 | 8.92:1 |
| muted-foreground / muted | 5.10:1 | 7.91:1 |
| primary / background | 6.92:1 | 9.34:1 |
| primary-foreground / primary | 7.66:1 | 8.33:1 |
| destructive / background | 5.94:1 | 7.50:1 |
| input (control border) / background | 3.70:1 | 5.82:1 |
| border (hairline) / background | 1.32:1 | 1.76:1 — decorative, OK |

Weak pairs found **outside** the tokens and fixed:

- **[static]** Conversation accent color (`--primary` overridden inline
  with a dark hex in both themes): in the dark theme your own bubble had
  `primary-foreground` text (#0E241D) on clay/ink/plum = 2.34 / 1.03 /
  1.67:1, and the sender name `text-primary` on the card 1.15–2.62:1.
  Fix: the light theme gets a white `--primary-foreground`, the dark one
  light variants of the same hues (`index.css`,
  `[data-conversation-color]`, all ≥ 8:1 on a dark card).
  Ochre darkened `#B07D10` → `#8A5F0B` (white text 3.63 → 5.64:1),
  also the swatch in chat settings.
- **[static]** Story "ochre" background `#C98A1B` with white text = 2.94:1
  → `#8A5F0B` (5.64:1).
- **[static]** Read posts: opacity 0.62 (globals) + the
  `opacity-70` utility gave muted ≈ 3:1 on paper, and the utility in the utilities
  layer cancelled the hover-restore from globals. Now 0.92 in `index.css`
  (muted ≥ 4.5:1), hover/focus-within restores 1, utility removed.
- Chat bubble meta (opacity-75) checked: 4.81–7.86:1 — no changes.
  Avatars (white on tokens): 6.78–7.66:1 — no changes.

## Global styles (`index.css`, `__root.tsx`)

- **[static]** `body { overflow-x: clip; overflow-wrap: break-word }`
  — end of horizontal page scroll from long German compounds;
  `clip` (not `hidden`) does not create a scroll container, sticky works.
- **[static]** `h1–h3 { hyphens: auto }` (lang set on shell/landing/auth
  roots); `input/select/textarea { max-width: 100% }`
  (datetime-local has a large intrinsic width).
- **[render]** Toasts (sonner): `mobileOffset` above the mobile bottom
  navigation + safe-area, 1rem side margins. Sonner has z-index
  999999999 — toasts deliberately above modals (action feedback).

## Shell / navigation

- **[render]** Left rail (md+): `h-dvh` + its own scroll — the expanded
  "More" (9 items × 44px + brand) did not fit in 1366×768
  and cut off the bottom along with the shortcuts button.
- **[render]** Right rail (xl): a sticky column taller than the 768px
  viewport cut off suggestions/footer with no way to scroll to them —
  `max-h-[calc(100dvh-4rem)] overflow-y-auto`.
- **[static]** Mobile bottom navigation: safe-area also on the sides
  (landscape/notch), tighter horizontal item padding (`px-1`,
  `min-w-0`) — longer German/Ukrainian labels truncate later;
  the aria-label carries the full name with the badge anyway.
- **[static]** Content: bottom padding `calc(6rem + safe-area)` —
  the last element does not hide under the navigation + home indicator.
- **[static]** Shortcuts dialog: z-20 → z-50 (it was under the mini-chat
  and the z-40 feedback button), `max-h` + internal scroll +
  safe-area; descriptions wrap instead of squeezing `kbd`.
- **[static]** Trending in the right rail: skeleton instead of just
  loading text (existing `PeopleSkeleton`).

## Feed / post-card / composer

- **[render]** Post-card: the "hidden" banner and quote composer were
  flex-row children of the article — they rendered as a narrow column
  next to the content. The article now has `flex-wrap`, and both `basis-full`.
- **[static]** Author avatar `shrink-0`; the "likers" label on
  <sm replaced with an icon (aria-label unchanged) — fewer action rows
  at 360px.
- **[static]** Composer: content-warning field `min-w-56` →
  `min-w-[min(14rem,100%)]` (at text size L, 14rem = 252px
  overflowed the column); the `@/#` suggestion list has a `40dvh` cap +
  scroll + `truncate` with `title`; link preview: `title` on
  truncated fields; schedule field `text-base` (iOS zoom)
  and a wrappable label; gallery grid 3 columns on the phone
  (the 44px delete button does not cover the thumbnail); article title
  in the preview `break-words`.
- **[render]** Home: the tab bar + 2 selects + refresh did not
  fit in one row at 360px (German) — `flex-wrap`,
  selects `text-base` with `max-w-36`, refresh as an icon on <sm
  (aria-label from an existing key).
- **[static]** RichText: hashtag/mention `[overflow-wrap:anywhere]`.

## Messages

- **[render]** Chat composer: 7 toolbar buttons of 44px +
  textarea in one row left the textarea ≈ 0px at 360px.
  Now the textarea takes the full row on the phone, tools + send below
  it; from `sm` the layout is unchanged. The composer's bottom padding
  accounts for safe-area (fullscreen/mini-chat).
- **[render]** Thread header: 6 icon buttons squeezed the
  conversation name to ~30px — `flex-wrap` + name `min-w-28`
  (buttons move to a second row instead of truncating the name),
  `title` on the name.
- **[static]** Touch targets 32px → 44px: reaction chips,
  message actions (react/reply/comments/more), "retry",
  member chips in the picker, sticker removal and the story "+"
  (44px hit area, visual circle still 24px).
- **[static]** Conversation row actions (mini-chat/pin/
  archive): they were a 3×32px column visible only on hover —
  invisible on touch tablets, and the row ~96px tall.
  Now a 3×44px row, visible up to `lg`, hover only from `lg`.
- **[static]** The message requests row wraps (German accept/reject
  buttons do not squeeze the text); conversation name `title`.
- **[static]** Thread height `svh` → `dvh` (on-screen
  keyboard), `min-h-[28rem]` only from `sm` (on a small screen
  with the keyboard it forced overflow under the navigation); the conversation list
  in the lg column has its own scroll; thread fullscreen `h-dvh`.
- **[static]** Poll in a bubble: `min-w-56` → width
  limited by the viewport; panel inputs (search/poll/
  schedule/edit/invitation code) `text-base`; search results
  in the thread capped at `40dvh`; header skeleton `max-w-full`.
- **[static]** Mini-chat: `max-h` relative to `dvh`, panel
  `70dvh`. Create/forward dialogs: `dvh` + safe-area.

## Profile / settings / explore / search

- **[static]** Profile: header actions `min-w-0` (was
  `shrink-0` — with many buttons an overflow risk), status/
  music/stats `break-words`, website link `py-2.5` (touch
  target ~44px with `break-all`), profile links `break-all`.
- **[static]** Settings: field `min-w-56/48` → `min(…,100%)`;
  the follow requests row wraps long names/handles.
- **[static]** Explore: skeletons on the discover/people/
  top-week lists (existing components) instead of loading text;
  navigation tiles `break-words` (German); hashtag `title`.
- **[static]** Profile-tabs: people list skeleton, tabs
  tighter on the phone, list buttons wrap.
- **[static]** Search: sorting select `text-base`,
  `max-w-40`, focus-visible like the other selects.

## Modals / dialogs / overlays

One rule after the audit: dialogs z-50 (above the mini-chat,
feedback and tour z-40, above the bottom navigation z-10),
`max-h` in `dvh` + internal scroll + `overscroll-contain`,
bottom padding with safe-area for bottom sheets.

- **[static]** Post-extras, story viewer, media lightbox:
  z-30 → z-50 (they were under the mini-chat/feedback).
- **[static]** Feedback dialog: `max-h`/scroll was missing —
  with the keyboard the send button fell off screen; the opening
  button above safe-area, `max-w` of the viewport.
- **[static]** Share dialog: bottom-sheet safe-area, `dvh`,
  header `break-words`, `title` on the URL.
- **[static]** Command palette: offset `min(10dvh,4rem)`,
  list `min(55dvh,32rem)` (the keyboard does not cover results).
- **[render]** Call overlay: scrollable on low screens,
  name `break-words`, smaller PiP on the phone.
- **[static]** PWA-update toast: it was `bottom-4` — it covered
  the mobile bottom navigation; now above it (+safe-area), height
  cap. Tour: safe-area + height cap + scroll.
- **[static]** Stories/notes/chat folders: horizontal lists
  `overscroll-x-contain` (the gesture does not drag the page), story
  name `title`.

## Landing / auth

- **[render]** Landing header 360px: wordmark + theme + CTA
  ("Створити обліковий запис" / "Konto erstellen") — the CTA can
  now wrap/shrink instead of overflowing; sticky header
  with `padding-top: safe-area` (PWA/notch).
- **[render]** Auth: dark panel compact on the phone
  (smaller title/padding) — form reachable without scrolling
  at 360×800; `min-h-dvh` (keyboard), safe-area at the bottom,
  entry animation respects `motion-reduce`.

## Admin (general styles only, `components/admin/shared.tsx`)

- **[static]** Table: wrapper `max-w-full`, `overscroll-x`,
  `tabIndex=0` (keyboard scrolling), `min-w` in rem (scales
  with text size); cells/headers `break-words`; stats
  `break-all` for long numbers. The admin page and monitoring
  untouched.

## Verified, no changes

- Navigation/action touch targets: apart from the listed exceptions,
  `min-h-11` everywhere (the Button from packages/ui has `min-h-11` by default,
  icon variants 44px). Icon-only buttons have aria-labels
  (scanned automatically — no gaps).
- Focus-visible: global 2px fallback in `index.css` + explicit
  outlines in components; forced-colors handled.
- Skeletons: feed, messages, notifications, profile, people
  existed; the missing ones on the main lists were added above.
- Tables: the only `<table>` elements are admin (scroll wrapper) and the journal
  calendar (7 columns, `text-center`, fits at 360px).
- `100vh/h-screen`: none; used `svh` replaced with `dvh`
  where the keyboard matters (thread, dialogs, auth,
  onboarding, mini-chat, command palette).

## Requires browser verification (live render)

1. Shell 1366×768: left rail scroll with "More" expanded,
   right rail xl (sticky scroll), 768×1024 icon rail.
2. Bottom navigation 360px in German/Ukrainian: label truncation, 99+ badge.
3. Post-card: hide banner and quote composer in a full row;
   action row density at 360px; read post 0.92.
4. Chat composer 360px: two-row layout; thread header
   with button wrapping; thread height with the keyboard
   (iOS Safari `dvh`, Android Chrome).
5. Conversation accent colors in the dark theme (clay/ink/plum/ochre)
   and ochre in light; ochre story background.
6. Dialogs as bottom sheets on a device with a home indicator
   (safe-area), feedback with the keyboard, command palette.
7. Mobile toasts above the navigation; PWA toast and tour above the navigation;
   feedback button vs open mini-chat on md (both bottom right —
   the mini-chat covers the feedback button, deliberately unchanged).
8. Landing header 360px Ukrainian/German; auth 360×800 (form without
   scrolling); home tab bar in German.
9. Conversation row actions on md (visible) vs lg (hover).

## TODO / out of scope (no new i18n keys)

- No new UI texts — nothing requires adding keys.
- The `Button` from packages/ui has `whitespace-nowrap shrink-0` — long
  German labels in tight flex rows may overflow; in the audited
  places rows have `flex-wrap`, but a global change belongs to the
  `packages/` package (out of scope).
- The 1.32:1 hairline border is decorative; if it were to carry
  meaning (e.g. card borders as the only separator), the token in packages/ui
  would need raising.

## Verification

- `apps/web`: vitest 164/164 (baseline 164; one run during
  parallel i18n/admin edits showed 2 fails, a repeat on the
  stabilized tree 164/164), `vite build` OK,
  `node scripts/check-i18n.mjs` clean.
- The generated CSS contains the new arbitrary classes and
  `[data-conversation-color]` rules (checked in `dist/assets/*.css`).
