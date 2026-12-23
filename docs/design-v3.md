# Design v3 (Stage 7)

Status: implemented in code, **not committed** as part of this stage.
The v2 identity is preserved: warm paper, ink, deep green, serif display,
zero gradients and decorative effects. Personalization (green/clay/ink
accent, density, contrast, quiet, text size, animation reduction) works as
before — v3 does not override it.

## Tokens and typography

`apps/web/src/index.css` adds `--v3-*` tokens (page title size via
`clamp()`, section rhythm, text measure, minimum touch target 44px,
focus-ring thickness/offset, microinteraction durations and easing) and the
classes `.v3-title`, `.v3-subtitle`, `.v3-section-title`, `.v3-page`,
`.v3-enter`, `.v3-press`. Colors still come exclusively from the v2 tokens
in `packages/ui/src/styles/globals.css`. Headings of the main pages
(home, notifications, messages, profile, 404/error, onboarding) use
`.v3-title`; the remaining pages have the same size/rhythm from Tailwind
classes and can migrate gradually.

Microinteractions animate only `transform`/`opacity`, 140–200 ms.
`prefers-reduced-motion` and the app preference (`data-reduce-motion`)
disable v3 animations (global rules in globals.css additionally shorten all
transitions).

## Accessibility — status 🟠 (without declaring full AA)

Done in code:

- a skip link exists in the shell and leads to `#main-content`
  (`tabIndex={-1}`, no ring after the jump);
- a global `:focus-visible` fallback — a 2px ring in the `--ring` color
  with a 2px offset for elements without their own outline; `forced-colors`
  mode uses `Highlight`;
- touch targets for navigation, the palette, onboarding, and notification
  actions are at least 44px (`min-h-11`);
- command palette: combobox/listbox/option, `aria-activedescendant`,
  arrows/Enter/Esc; onboarding: `progressbar`, `aria-pressed` on chips,
  `aria-live` for the step; skeletons: a single `role="status"` with a
  localized label; empty-state illustrations are decorative
  (`aria-hidden`);
- contrast of v2 text/background pairs is covered by the
  `design-system.test.ts` tests (≥4.5:1 for the main pairs in light/dark).

Not verified live: a full WCAG 2.2 AA audit (screen reader, 200/400% zoom,
focus order in every route, contrast of all hover/disabled states, touch
targets outside the shell). That is why the status is 🟠, not "AA passed".

## Onboarding `/onboarding`

Four skippable steps: catalog interests (`unique.setMyInterests2`),
profile (name and bio), discovery, and preferences. Interests are saved only
on Continue. Discovery uses the current viewer's `user.suggestions` and
`extras.listSpaces`: up to three Spaces from the current directory page,
filtered at the server before pagination to Spaces with a public channel
and no existing membership. Picks each have a different owner.
Matches to saved catalog interests in the Space name or description come
first; other eligible Spaces keep directory order. A Space opens as a
preview, never as an automatic membership. People are followed only by
pressing Follow. Empty results show no invented people, posts or Spaces.

On the final step readers can choose For you or Following for their first
feed. The tab choice is applied on Finish; changing interests invalidates
the old feed so Home refetches eligible posts. Quiet mode with
recommendations disabled remains authoritative and does not request
discovery picks. Language, theme and accent still apply immediately.

Progress is local to this browser **and this account**
(`incommon:onboarding:<viewerId>`: status and step). Home offers setup
after a successful interests read when interests are empty, or resumes a
wizard already in progress. Opening a deep-linked post, Space, or message
never diverts the reader. Finishing or dismissing the wizard stops automatic
offers on this device. The old device-wide key is not imported: its owner is
unknown.

## Layout and navigation

- Phone (<md): a bottom bar with Home, Explore, **New post** (compose),
  Notifications, Messages (badge), Profile; safe-area as before.
  Search/Bookmarks/Drafts are in the command palette and the md+ rail.
- Tablet (md): a 5rem icon rail with the "i" mark, `sr-only` labels;
  from lg, full labels and the wordmark.
- The **More** section (md+, expandable, `aria-expanded`): Live, Daily,
  Projects, Friends, Settings, and Admin only for staff
  (`admin.me.isStaff`). On a phone, these places are opened by the command
  palette (the magnifier button in the header).
- Gestures: swipe left/right on the feed panel switches the For
  you/Following tabs (not in quiet mode without recommendations); swipe
  down/right on the mini-chat header closes it. Direction is computed by
  the pure `swipeDirection` function (min. 56px, axis dominance 1.6×, max
  700ms), unit-tested.

## Command palette (Ctrl/Cmd+K)

Pages, actions (new post with composer focus, settings), and people from
the existing `user.search` (from 2 characters, 30s cache). Ranking:
prefix > word start > substring > subsequence, case- and
diacritic-insensitive (`rankCommands`). Admin only for staff. The button in
the shell header also opens it by touch.

## Hover card, notifications, skeletons, undo, empty states

- `ProfileHoverCard`: 350ms delay (closing 180ms), data from
  `user.profile` in the React Query cache (stale 60s), Esc/blur closes it.
  Wired into rail suggestions and the post author's name.
- Notifications: on FOLLOW/FOLLOW_ACCEPTED, "Follow back" (only when you
  do not follow them yet — state from `user.profile`) and a message action
  opening the conversation (`chat.createDm`) directly from the list.
- Skeletons: `FeedSkeleton`, `MessagesSkeleton`, `ProfileSkeleton`,
  `PeopleSkeleton` — wired into the feed, the conversation/request list,
  favorite messages, notifications, the user profile, and suggestions.
- Undo toast (`components/undo-toast.ts`, 8s): hiding a post is undone via
  `post.unhide`, archiving a conversation via
  `chat.updateMySettings({archived:false})`. Deleting a post has no restore
  endpoint, so the API call is deferred by the undo window (the card
  disappears immediately; navigating during the window commits the deletion
  instead of silently leaving the post).
- Empty states: `EmptyState` with its own inline SVGs in the v2 style
  (feed/people/bell/messages/compass/leaf, no external assets), icon + text
  + action; wired into the feed, notifications, conversations, favorites,
  and onboarding.

## i18n

50 new `design.*`/`nav.*` keys × 6 languages (pl/en/de/es/fr/uk), added
with a Python script. `node scripts/check-i18n.mjs` — clean. Zero
hardcoded UI texts in the new components.

## Limitations

- No live audit (browser/screen reader) — see the 🟠 status.
- Swipe works on the feed panel and the mini-chat header; there are no
  gestures on post cards or in the conversation list (risk of conflict
  with scrolling).
- Deferred post deletion: closing the browser tab within the 8s window
  before it is committed may leave the post (no soft-delete in the API).
- The hover card does not occur on touch devices — the link works as
  before.
- Headings of routes outside the main lists have not been mass-rewritten
  to `.v3-title` (the same rhythm, gradual migration).
