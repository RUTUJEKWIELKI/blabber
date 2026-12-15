# incommon audit — comprehensive report

**Audit date:** December 14, 2026, 20:42–20:57 CET
**Scope:** browser audit of a logged-in session at `http://localhost:3001` (viewport 1534×847) plus a review of the repository code and documentation.
**Mode:** read-only. During the audit nothing was published, sent, deleted or saved. After testing the Polish version, the interface language was restored to English. The report contains no email address and no private message content.
**Tool limitations:** viewport resizing was unavailable, and the browser console and network preview were unavailable. Categories that could not be checked are marked as unverified instead of guessing scores.

In the report, facts from observation are separated from recommendations. Identifiers A01–A29 refer to findings from the browser audit; priorities P0–P4 and difficulty S/M/L are defined in section 14.

---

## 1. Audit summary

### Verdict

**incommon is not ready for a public release.** The product has a working social platform skeleton and a very broad feature set, but key paths (messages, search, drafts, profile privacy) have confirmed defects, and the information architecture has collapsed under the weight of dozens of parallel modules. The most serious finding is privacy-related: the profile preview “as someone else” shows the email address despite the visibility setting “only me” (A01, P0). Until this defect is fixed and the critical paths are verified with end-to-end tests, a public release would be irresponsible.

### Strengths (facts from observation)

- A clean, three-column layout (navigation / content / right rail) consistent with social platform conventions.
- Readable typography and a consistent light theme after the redesigns.
- The keyboard shortcuts and feedback dialogs close with the Escape key; the search field receives autofocus.
- Loading skeletons exist; the browser Back button works correctly.
- The Polish language version is complete (i18n audit in code: zero hardcoded strings outside the allowlist, 6 languages).
- Empty states include a hint for the next step, not only a message about missing content.
- Code discipline: only 14 hardcoded hex colors in 4 files, zero Tailwind palette classes, zero TODO markers, all images have an `alt` attribute.

### Weaknesses (facts from observation)

- **Privacy:** the “View as someone else” preview reveals the email and shows private tabs and the edit profile button (A01).
- **Messages:** clicking a conversation changes the URL, but the thread panel stays on “Select a conversation” even after more than 8 seconds (A02). This is the messenger's core function and it does not work in the observed session.
- **Search:** a phrase present in feed posts returns “No posts found”, even though a hashtag with that content exists and contains 1 post (A03).
- **Drafts:** duplicates, a draft with a raw ISO timestamp as its content, an update time that changes on every visit (A04).
- **Information architecture:** dozens of sections with similar names (Common, Common Ground, Projects, Boards, Spaces, Feeds, Studio, Time Capsule, Ask Me, Daily, Live…), creation forms before the content list, settings as one giant page (A09, A10, A12).
- **Inconsistent settings states:** parent and child toggles contradict each other (Quiet Off with sub-items On, “Hide counters” On with visible counters, automatic dark theme “from 19:00” while at 20:51 the interface is light, a turquoise accent with blue buttons) (A13).
- **Verification:** the project documentation does not mark any feature as verified end-to-end (✅); 204 Playwright tests are written but 0 have been run; Lighthouse unmeasured; CI blocked by GitHub Actions billing; RC1 described in the documentation as not ready for testers without `verify:all` with Docker, E2E, backup+restore and HTTPS.

### Release readiness

The product is at the stage of an extensive prototype / closed beta. The conditions for entering external testing should be: fixing A01–A05, working message threads and search confirmed by E2E tests on a live database, green CI, and backup+restore verified in practice. Features dependent on environment configuration (GIFs, Web Push, SMTP, OAuth, translations, passkeys) and the lack of E2EE must be communicated directly, without suggesting they work by default.

---

## 2. Quality assessment

Scale 1–10. Unverified categories are marked explicitly instead of being given a score.

| Category | Score | Justification |
|---|---|---|
| Overall appearance | 6/10 | Clean light three-column layout, but forms before content, empty sections and accent mismatches lower the impression of polish. |
| UI | 5/10 | Components exist and are recognizable, but the composer, post menu and right rail have hierarchy and collision problems (A14–A17). |
| UX | 4/10 | Core paths (messages, search, drafts) fail; the information architecture is overwhelming (A02–A04, A09). |
| Visual consistency | 4/10 | A spread of radii, paddings and font weights in code; contradictory settings states; two tab systems in search (A13, A21). |
| Responsiveness | unverified | Viewport resizing unavailable in the audit tool. |
| Functionality | 5/10 | A broad scope works at the navigation and reading level, but defects in core features are confirmed. |
| Intuitiveness | 4/10 | A new user will not distinguish Common from Common Ground, and the active navigation item often points to the wrong section (A07, A09). |
| Navigation | 4/10 | Wrong active-item highlighting on at least 7 routes; groups unreachable from navigation (A07). |
| Typography | 6/10 | Readable, but the weight hierarchy is weak (`font-semibold` ×738 vs `font-medium` ×282 and `font-normal` ×21 in code). |
| Performance | 4/10 (perceived) | Transitions leave old content under a new URL; `/live` shows a full-screen “Checking your session” (A08). Metrics not measured. |
| Accessibility | 4/10 | Weak focus indicator, nested links in a post, raw user IDs, pale disabled states (A27). |
| Mobile version quality | unverified | No way to change the viewport; from code it is known that mobile navigation hides Search/Bookmarks/Drafts. |
| Fit for large screens | 5/10 | At 1534×847 the layout is correct, but the right rail remains in task views too (Messages, Settings), wasting space (A17, A18). |
| Professionalism | 4/10 | Messages with environment variable names, “Search 2.0 / Profile 3.0” jargon, raw UA/IP (A06, A26). |
| Readiness for public release | 3/10 | P0 privacy defect, broken threads and search, zero E2E tests run, blocked CI. |


---

## 3. Biggest problems

Ordered by user impact and release risk:

1. **A01 (P0) — email leak in the profile preview.** “View as someone else” shows the email address despite the “Only me” setting, plus an “Edit profile” button and private tabs. The preview does not reproduce the public view, so the user has no way to verify what others really see. This is a trust defect, not cosmetics.
2. **A02 (P1) — the message thread does not open.** The URL changes to `/messages/[id]`, the panel still shows “Select a conversation” after more than 8 seconds. “Open full conversation” in the mini window only closes the mini window. A messenger without an openable thread does not deliver its core promise.
3. **A03 (P1) — search does not find existing posts.** A phrase from the feed returns “No posts found”, even though the hashtag contains a post. Search is the main content discovery mechanism; a false zero results undermines trust in the whole product.
4. **A04 (P1) — drafts duplicate and contain junk.** Duplicates, a raw ISO timestamp as content, an update time refreshed on every visit. The user loses track of which draft is the right one.
5. **A09 (P2) — feature creep and collapsed information architecture.** Dozens of sections, duplicate names (Common / Common Ground / Projects), no single entry point. Even working features are undiscoverable.
6. **A07 (P1) — active navigation points to the wrong section** on the routes `/live`, `/daily`, `/projects`, `/friends`, `/studio`, `/spaces`, `/boards`; `/personalize` highlights nothing. The user loses their sense of place.
7. **A13 (P2) — settings contradict themselves.** The states of toggles, counters, the automatic theme and the accent do not match the interface's actual behavior.
8. **No end-to-end verification.** 204 Playwright tests written, 0 run; CI blocked by billing; the documentation itself describes RC1 as not ready for testers. Without this, every next feature package increases the risk of a regression nobody notices.

---

## 4. Full list of functional bugs

Each entry: location, observed behavior, why it is a problem, recommended solution, priority and difficulty.

### A01 — Profile preview reveals the email (P0, difficulty M)
- **Location:** `/profile`, “View as someone else” mode.
- **Fact:** the account email address is visible in the preview, even though the email visibility setting is “Only me”. The “Edit profile” button and private tabs are also visible.
- **Why:** the preview should show exactly the public view. If it shows more, the user cannot verify their privacy; if the same mechanism feeds the real public view, the email may be disclosed to other users.
- **Solution:** build the public view and the preview on the server from the same, filtered DTO (without private fields), hide owner actions in the preview, add a regression test: an account with email “Only me” returns the email neither to the owner in preview nor to another user via the API.
- **Expected result:** preview identical to a third party's view; no private fields in the API response.

### A02 — Message thread does not load (P1, M)
- **Location:** `/messages/[id]`, chat mini window.
- **Fact:** clicking a conversation changes the URL, the panel still shows “Select a conversation” after more than 8 seconds. The “Open full conversation” action only closes the mini window.
- **Why:** the messenger's core path is unavailable; a deep link to a conversation does not work.
- **Solution:** diagnose thread loading (query, route parameter, render condition), add a skeleton and an error state with a retry button, fix the mini window action, cover with an E2E scenario opening a thread from the list, from the mini window and from a direct URL.
- **Expected result:** the thread opens from the list, from the mini window and after pasting the URL; a loading error is visible and recoverable.

### A03 — Search returns a false zero results (P1, M)
- **Location:** `/search?q=test`.
- **Fact:** the message “No posts found”, even though posts with that phrase are visible in the feed and the hashtag contains 1 post.
- **Why:** search that does not find existing content is worse than no search — it teaches the user that the content does not exist.
- **Solution:** check query normalization (case, diacritics, quotes), the index and the range of searched fields; add tests for phrases from content, a hashtag and a quote.
- **Expected result:** a post visible in the feed is found by a content fragment and by hashtag.

### A04 — Duplicates and junk in drafts (P1, S)
- **Location:** `/drafts`, composer.
- **Fact:** the list contains duplicate drafts; one draft has a raw ISO timestamp as its content; a draft's update time changes on every visit to the composer.
- **Why:** drafts are meant to protect the user's work; duplicates and false dates destroy trust and make choosing the right version harder.
- **Solution:** one autosave record per draft (upsert by a stable ID), deduplication of existing ones, a readable date format, updating `updatedAt` only on an actual content change.
- **Expected result:** one draft = one entry, the date reflects the last content edit.

### A05 — Profile form is not prefilled (P1, S)
- **Location:** `/settings`, Edit profile section.
- **Fact:** the Username field is empty despite an existing account; the Country/City placeholders look like entered values.
- **Why:** an empty field suggests there is no username and risks overwriting data on save; a placeholder posing as a value is misleading.
- **Solution:** prefill all fields from the account, placeholders clearly marked as a hint (e.g. “e.g. Poland”), block saving until the data has loaded.
- **Expected result:** the form reflects the account state; saving without changes deletes nothing.

### A06 — Message with environment variable names (P1, S)
- **Location:** `/live`.
- **Fact:** the feature-unavailable message lists environment variable names.
- **Why:** the user has no access to the server configuration; such a message looks like a leak of the system's insides and does not say what to do.
- **Solution:** a product message (“Live broadcasts are not enabled in this instance yet”) with a possible help link; technical details only in logs and the admin panel.
- **Expected result:** a message understandable to the user, without variable names.

### A07 — Wrong active navigation highlighting (P1, M)
- **Location:** global navigation.
- **Fact:** `/live` highlights Messages, `/daily` and `/projects` — Explore, `/friends` and `/studio` — Profile, `/spaces` — Messages, `/boards` — Bookmarks, `/personalize` highlights nothing.
- **Why:** the active state is the main “where am I” signal; a wrong signal is worse than none.
- **Solution:** an explicit route → navigation item mapping (with prefixes), `aria-current="page"` on the active item, a unit test of the mapping for all logged-in routes.
- **Expected result:** every route highlights its section or deliberately none (e.g. legal pages), and a screen reader announces the current page.

### A08 — Page transitions leave old content (P2, M)
- **Location:** globally; especially `/live`.
- **Fact:** the URL changes, and the old content and tab title stay until the new page loads; `/live` shows a full-screen “Checking your session”.
- **Why:** the user does not know whether the click worked; a full-screen session message on a logged-in account looks like being logged out.
- **Solution:** a skeleton in the `main` area on route change, immediate title update, a session message only when there is actually no session.
- **Expected result:** every transition gives an immediate progress signal where the content is.

### A11 — Adding to a collection requires a manual post ID (P2, S)
- **Location:** `/bookmarks`.
- **Fact:** “Add to collection” requires typing the Post ID manually.
- **Why:** the user does not know and should not know internal identifiers.
- **Solution:** a picker with a list of saved posts (thumbnail, author, content fragment) and search.
- **Expected result:** adding to a collection without knowing the ID.

### A13 — Contradictory settings states (P2, S)
- **Location:** `/settings`, personalization.
- **Fact:** Quiet master Off with sub-items On; “Hide counters” On with visible counters; passkeys marked unavailable while the “Add” section is visible; auto theme “Dark from 19:00”, yet at 20:51 the interface is light; a turquoise accent selected, buttons blue.
- **Why:** settings that do not describe reality are worse than their absence — the user cannot predict the effect of a change.
- **Solution:** one state model (source of truth) for every setting; sub-items disabled visually and functionally when the master is Off; hide unavailable feature sections; tests of state-to-render consistency.
- **Expected result:** every toggle describes the interface's actual behavior.

### A14 — Composer: empty surface and unlabeled icons (P2, S)
- **Location:** post composer (home and elsewhere).
- **Fact:** a large empty field surface, icons without labels, a character ring without a number, the Options panel visually broken, Escape does not close Options.
- **Why:** the composer is the product's most important action; unlabeled icons force guessing, and the lack of a character count makes writing to a limit harder.
- **Solution:** auto-height field, tooltips and `aria-label` on icons, an “x/limit” counter next to the ring, Escape closes Options and returns focus to the button.
- **Expected result:** a compact composer that grows with content and communicates the limit numerically.

### A15 — Composer fullscreen without a content column (P2, S)
- **Location:** composer in fullscreen mode.
- **Fact:** text stuck to the top of the screen, toolbar in a corner, no maximum column width and no clear close button (X). Escape works.
- **Why:** on a wide screen text lines are too long to read, and exiting the mode is not obvious.
- **Solution:** a centered column of about 720 px, toolbar next to the column, a visible X button, preserving the draft and attachments (already works after the earlier overlay fix).
- **Expected result:** fullscreen looks like an editor, not a stretched form.

### A16 — Post menu overlaps the composer (P2, S)
- **Location:** post card, “…” menu.
- **Fact:** 8 menu items overlap the composer and the Post button; no grouping of items.
- **Why:** a menu covering the publish action risks an accidental click; a flat list of 8 items is hard to scan.
- **Solution:** collision detection (flip/shift), grouping: actions on content / management / dangerous (delete, report) separated by a separator.
- **Expected result:** the menu never covers the composer; destructive actions clearly separated.

### A23 — Minor feed inconsistencies (P3, S)
- **Fact:** a view count of 0 on a liked post; a quote without a quoted-post card; no end-of-feed marker; the Following tab shows the same as For you without explanation.
- **Solution:** a views counter of at least 1 for the author/viewer, a quote card, an end-of-feed message, an explanation of the empty Following tab (“Follow someone to see posts here”).

### A24 — Ctrl+K command palette (P3, S)
- **Fact:** duplicated Actions items, a truncated list, no Stories and Groups entries.
- **Solution:** deduplication, a scrollable list with a visible scrollbar, a complete set of sections matching the navigation.

### A25 — Keyboard shortcut conflict (P3, S)
- **Fact:** the `g`+`m` sequence means both Messages and Media.
- **Solution:** unique assignments, the shortcut list generated from the same registry that handles the keys.


---

## 5. Full list of visual problems

### A17 — The right rail confuses and gets in the way (P2, S)
- The Search field in the rail looks like an input but is a link — the user clicks to type and gets taken elsewhere.
- The Trending section is inconsistent: sometimes it shows a hashtag with 1 post, sometimes the message “No hashtags”.
- The rail is visible in task views too (Messages, Settings), where it takes width from the working content.
- **Solution:** a real search input in the rail (or a clear button), one threshold for trends, hiding the rail in task views.

### A18 — Messages without a master–detail layout (P2, M)
- No list/thread split; the right rail remains; conversation actions available only on hover; 5 filters with one conversation.
- **Solution:** master–detail (list on the left, thread on the right), actions reachable by keyboard and touch, filters collapsible when there are few conversations.

### A19 — Chat mini window and the Feedback button (P2, S)
- The mini window's text actions are always visible and clutter the header; the floating Feedback button overlaps the mini window.
- **Solution:** mini window actions as icons with tooltips, an exclusion zone for the Feedback button (offset when the mini window is open).

### A20 — Explore: empty sections and duplication (P2, S)
- Empty sections one below another, Trending duplicated against the rail, 11 tiles with no visual priority.
- **Solution:** hide empty sections, one Trending in one place, hierarchy: content first, then the feature catalog.

### A21 — Search: two tab systems (P2, S)
- Two parallel tab systems, a “Search 2.0” header (versioning jargon), the header truncated under the sticky bar.
- **Solution:** one tab system, a product name without a version number, a sticky header offset.

### A22 — Notifications: settings before the list (P2, S)
- The notification settings section precedes the list; two empty messages at once.
- **Solution:** list first, settings behind a button/icon; one empty message.

### A28 — Charts without context (P3, S)
- Studio: an empty chart without axes and labels; activity “total 0” with a range ending yesterday.
- **Solution:** axes and units or a “no data in this period” message; a range including today.

### A29 — Minor visual inconsistencies (P3, S)
- Empty white bars on the profile; an avatar sometimes a letter, sometimes a photo in different places; different radii and shadows between cards; hex colors sometimes lowercase, sometimes uppercase in the personalization interface; “Show on map” checked by default (a privacy decision made for the user).
- **Solution:** one avatar component with a fallback, radius/shadow tokens (section 9), consistent hex notation, opt-in for location on the map.

### Observations from code (facts)
- Radii: `rounded-full` ×510, `rounded-xl` ×146, arbitrary values 8–18 px and parallel semantic tokens — no single scale.
- Card shadow pasted per component: 118 occurrences of inline `rgba`.
- Paddings without a single scale; arbitrary typography (e.g. `text-[17px]` ×97).
- Z-index without a scale: `z-50` ×18 up to `z-[70]` — a risk of layer collisions (visible in A16, A19).
- Internal names leaking into code/UI: `beta5`/`beta7`/`unique`/`extras` components, a `v3-title` class, a dead `home-empty-state` component.

---

## 6. UX and usability problems

### A09 — Feature creep and information architecture (P2, M)
- **Fact:** dozens of sections: Stories, Notes, Daily, Projects, Friends, Common, Media, Live, Spaces, Boards, Feeds, Studio, Time Capsule, Ask Me, Polls, Map, Journal, Challenges, Rewind and others; semantic duplicates Common / Common Ground / Projects.
- **Why:** the user does not build a mental model of the product; features compete for attention instead of complementing each other; every new section raises maintenance and testing costs.
- **Recommendation:** group features into 4–5 areas (Feed, Messages, Community, Creating, Account), one entry point per feature, experimental features behind flags/beta, a “More” catalog with descriptions instead of a flat list. Do not remove features — organize access to them.

### A10 — Creation forms before content (P2, S)
- **Fact:** on the Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule and Notifications pages, the creation form precedes the list of existing items.
- **Why:** the user comes for content and gets a form; with an empty list the form dominates the screen and looks like a requirement.
- **Recommendation:** list first, creation in a modal from a “New…” button, an empty state with one creation action.

### A12 — Settings as one giant page (P2, M)
- **Fact:** all settings sections on one page without sub-navigation; the sticky header covers content while scrolling.
- **Why:** finding a specific setting requires scrolling; the lack of section URLs prevents linking and help.
- **Recommendation:** subpages or tabs with URLs (`/settings/profile`, `/settings/privacy`, …), a table of contents on desktop, a correct sticky offset.

### A26 — Microcopy and localization (P3, S)
- **Fact:** versioning jargon in the UI (“Search 2.0”, “Profile 3.0”), a “server mail” message, raw User-Agent and “IP unknown”, Polish inflection and spacing errors (“2wpisów”, “Dołączył(a)grudzień”), native browser dates in Polish with an English interface.
- **Why:** such details signal a prototype; mixed date languages look like a bug, even when they result from system settings.
- **Recommendation:** product names without version numbers, messages written for the user, date formatting via `Intl` in the interface language, pluralization via `Intl.PluralRules` (the mechanism exists — verify coverage), the “Dołączył(a)” form replaced with a neutral construction.

### Other UX observations
- Mobile navigation hides Search, Bookmarks and Drafts (a fact from code) — core features require extra steps on a phone.
- Groups were not found in the navigation during the audit — if they exist, they are undiscoverable; that is an IA defect in itself.
- An empty feed and empty Explore sections do not lead the user to a first valuable action beyond a generic hint.

---

## 7. Audit of every subpage

Below only pages actually visited during the browser audit. “Works” means observed behavior in read-only mode; write actions were excluded from the audit.

### Home (feed)
- **Good:** clean layout, composer at the top, readable post cards, skeletons.
- **Bad:** composer too large and unlabeled (A14), post menu overlaps the composer (A16), views 0 on a liked post, quote without a card, no end of feed, Following = For you without explanation (A23).
- **Change:** a compact composer with a character counter, a grouped menu, end and empty-tab states.

### Explore
- **Good:** a rich catalog of content and features in one place.
- **Bad:** empty sections one below another, Trending duplication, 11 tiles without priority (A20); active navigation misleads for Explore subpages too (A07).
- **Change:** hide empty sections, content hierarchy above the catalog.

### Search
- **Good:** field autofocus.
- **Bad:** does not find existing posts (A03), two tab systems, “Search 2.0”, header truncated under sticky (A21).
- **Change:** fix the index/normalization and tests, one tab system.

### Notifications
- **Good:** the section exists with settings.
- **Bad:** settings before the list, two empty messages (A22).
- **Change:** list first, one empty state.

### Messages and mini window
- **Good:** the conversation list and mini window exist; filters present.
- **Bad:** the thread does not open (A02), no master–detail, the rail remains, actions hover-only, 5 filters with 1 conversation (A18), Feedback overlaps the mini window (A19).
- **Change:** fix thread loading as a P1 priority, master–detail layout, actions reachable without hover.

### Bookmarks
- **Good:** collections exist.
- **Bad:** form before the list (A10), adding to a collection requires a Post ID (A11), active navigation misleads for Boards (A07).
- **Change:** a post picker, list first.

### Drafts
- **Good:** drafts are saved automatically.
- **Bad:** duplicates, an ISO timestamp as content, false update dates (A04).
- **Change:** upsert of a single autosave, deduplication, readable dates.

### Profile (including View as, followers/following)
- **Good:** a complete profile presentation, follower lists work.
- **Bad:** the preview reveals the email and private elements (A01), empty white bars, an inconsistent avatar (A29).
- **Change:** a server-side public view and a privacy regression test before any release.

### Settings (all sections)
- **Good:** a broad settings scope, including privacy and personalization.
- **Bad:** one giant page, sticky covers content (A12), contradictory states (A13), an empty Username and misleading placeholders (A05), jargon and raw technical data (A26).
- **Change:** subpages with URLs, one state model, form prefill.

### Friends
- **Good:** the section exists independently of follow.
- **Bad:** active navigation shows Profile (A07); a form-based approach instead of a list (the A10 pattern).
- **Change:** navigation mapping, list first.

### Live
- **Good:** the page exists and communicates unavailability.
- **Bad:** a message with environment variable names (A06), full-screen “Checking your session” (A08), active navigation shows Messages (A07).
- **Change:** a product message, a skeleton in main, correct highlighting.

### Daily, Projects
- **Good:** the Daily Question and projects features exist.
- **Bad:** active navigation shows Explore (A07), form before the list in Projects (A10).
- **Change:** navigation mapping, list first, a clear place in the IA (A09).

### Common (all tabs) and Common Ground
- **Good:** extensive community features and interest matching.
- **Bad:** semantic duplication of Common / Common Ground / Projects (A09); the user does not know where to start.
- **Change:** one entry point, descriptions of the differences, possibly merging the sections.

### Media
- **Good:** a media center exists.
- **Bad:** the `g`+`m` shortcut conflict with Messages (A25).
- **Change:** a unique shortcut and a shortcut registry as the source of truth.

### Personalize
- **Good:** accent and theme personalization exists.
- **Bad:** no active navigation (A07), accent inconsistent with buttons, auto-theme inconsistent with the time (A13), hex sometimes lowercase, sometimes uppercase (A29).
- **Change:** one theme/accent state model, consistent color notation.

### Events, Local, Spaces, Feeds, Boards
- **Good:** the features exist and are reachable from the “More” menu.
- **Bad:** forms before the list (A10), active navigation misleads for Spaces and Boards (A07), “Show on map” checked by default (A29).
- **Change:** list first, navigation mapping, location opt-in.

### Studio
- **Good:** creator statistics exist.
- **Bad:** an empty chart without axes, an activity range up to yesterday (A28), active navigation shows Profile (A07).
- **Change:** axes/units or a no-data message, a range up to today.

### Time Capsule, Ask Me
- **Good:** unique features that set the product apart.
- **Bad:** form before the list in Time Capsule (A10); the features get lost in the thicket of sections (A09).
- **Change:** list first, a clear place in the IA as distinguishing features, not further catalog items.

### Post detail
- **Good:** the post page exists with actions.
- **Bad:** nested links in the post card (A27), a menu overlapping the composer (A16).
- **Change:** one interactive element per action, menu collisions.

### Dialogs: Feedback, Shortcuts, More menu, Ctrl+K palette
- **Good:** Escape closes the Feedback and Shortcuts dialogs; the “More” menu organizes the excess of sections.
- **Bad:** Feedback overlaps the mini window (A19), the palette has duplicates and gaps (A24), the composer's Options does not close with Escape (A14).
- **Change:** exclusion zones for floating elements, a complete palette, consistent Escape behavior.

### Pages from code, not visited in the browser
From the route definitions there are additionally: public `/`, `/changelog`, `/help`; auth (login, register, forgot, reset); `users/$id`, `users/by-username/$username`, `tags/$tag`, `onboarding`, `status`; an admin panel with 14 tabs; server-side share/embed/sitemap/health. They were not subject to browser observation in this audit (section 17), so their appearance and behavior are not assessed.


---

## 8. Responsiveness and mobile devices

**Fact:** the audit tool did not allow changing the viewport size, so responsiveness and the mobile version are **unverified**. None of the sizes were tested: 3440×1440, 2560×1440, 1920×1080, 1536×864, 1440×900, 1366×768, 1024×768, 768×1024, 430×932, 390×844, 360×800, 320×568. The only observed size is 1534×847.

What is known from code (facts, not render observations):
- The main navigation has 8 items, the “More” menu another 8 plus admin; on mobile, Search, Bookmarks and Drafts are hidden.
- Layout after the redesign: sidebar `clamp(240px,17vw,320px)`, content `minmax(0,1fr)` capped at 820 px, rail `clamp(300px,23vw,420px)` from the xl breakpoint; tablet with an icon sidebar, mobile with bottom navigation.

Risks requiring live verification (test recommendations, not stated defects):
- Ultrawide: whether content capped at 820 px does not leave excessive emptiness next to a 420 px rail.
- 360×800 and 320×568: the post action row, composer, “…” menu, dialogs and composer fullscreen.
- Touch targets below 44 px, hover-only actions (A18) on touch devices.
- Sticky headers covering content (observed on desktop in Settings and Search — A12, A21) at small screen heights.

---

## 9. Consistency of the whole interface

Facts from observation and code:

- **Settings states inconsistent with behavior** (A13) — the most serious inconsistency, because it concerns trust, not aesthetics.
- **Two tab systems** in Search (A21); feed, profile and search tabs behave differently.
- **Radii:** `rounded-full` ×510, `rounded-xl` ×146, arbitrary 8–18 px and semantic tokens in parallel. Cards, buttons and inputs do not share one scale.
- **Shadows:** 118 inline `rgba` — a card shadow pasted per component instead of a token.
- **Typography:** arbitrary sizes (`text-[17px]` ×97 and others), a weak weight hierarchy (`font-semibold` ×738, `font-medium` ×282, `font-normal` ×21). Too much semibold text = nothing is highlighted.
- **Z-index without a scale** (`z-50` ×18 … `z-[70]`), visible in the menu and Feedback button collisions (A16, A19).
- **Naming:** “Search 2.0”, “Profile 3.0”, `beta5`/`beta7`/`unique`/`extras` components, a `v3-title` class, a dead `home-empty-state`. Internal versioning should not be visible to the user or perpetuated in names.
- **Positive:** colors are disciplined (14 hardcoded hex in 4 files, zero Tailwind palette classes), and i18n is complete in 6 languages without hardcoded strings. A token foundation exists — what is missing is consistency in radii, shadows, spacing and weights.

Recommendation: one set of tokens (section 13) and a grep audit in CI enforcing: a ban on arbitrary radii/sizes outside tokens, a ban on inline shadow `rgba`, a z-index scale as tokens.

---

## 10. Accessibility and performance

### Accessibility (A27, P3, M) — facts from observation and code
- A weak, hard-to-notice focus indicator during Tab navigation.
- Nested links in the post card (an interactive element inside an interactive element) — a problem for screen readers and keyboard navigation.
- “Previous/Next photo” labels in the Journal calendar do not describe the actual action.
- Raw user IDs visible in the interface instead of names.
- Pale disabled states with low contrast.
- From code: `aria-label` ×338 (a good sign), 6 candidates for icon buttons without a label, 0 images without `alt`, 176 inputs without `id`/`aria` heuristically (some may be wrapped in `<label>` — requires verification, this is not a stated defect).
- Active navigation without `aria-current` (A07) — a screen reader does not announce the current page.

Reference: WCAG 2.2 AA — criteria 1.4.3 (contrast), 2.4.7 (visible focus), 4.1.2 (name/role/value), 2.5.8 (target size, AA in 2.2). The above are confirmed observations; a full WCAG audit requires tests with a screen reader and 200% zoom, which were not performed.

### Performance — facts
- Perceived performance assessed at 4/10 based on transitions leaving old content (A08) and the full-screen session message on `/live`.
- Skeletons exist, which improves loading perception.
- **Not measured:** Lighthouse, Web Vitals, navigation time, number of queries. The console and network were unavailable, so console errors and failed requests were neither found nor ruled out.
- From the documentation: entry bundle after optimization 296 kB (gzip 91 kB) — that is build data, not a measurement on a user device.

Recommendation: measure Lighthouse and Web Vitals on home, profile and messages; add a performance budget to CI once CI is unblocked billing-wise.

---

## 11. What to remove, simplify or move

Recommendations (not facts). Principle: do not remove features, remove the excess of entry points and forms.

- **Merge / one entry point:** Common + Common Ground + Projects (A09); Trending in only one place (A20); the two Search tab systems into one (A21).
- **Move behind a modal:** all creation forms standing before a list — Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule (A10); notification settings behind a button (A22).
- **Hide contextually:** the right rail in Messages and Settings (A17); conversation filters when there are few conversations (A18); Explore sections without content (A20); the passkeys section when unavailable (A13).
- **Simplify:** the composer to auto-height with options in a panel (A14); the post menu into groups (A16); mini window actions into icons (A19); the Ctrl+K palette without duplicates (A24).
- **Remove from the interface:** environment variable names (A06), versioning jargon (A26), raw user IDs and User-Agent (A26, A27), the manual Post ID field (A11), the dead `home-empty-state` component from code.
- **Move to advanced settings:** rare options (e.g. personalization details) from the main Settings view after splitting into subpages (A12).

---

## 12. What is missing

Gaps stated or following directly from the findings (separated from optional ideas):

**Gaps critical for release:**
- E2E tests run on a live database (204 written, 0 run) and green CI (blocked by billing).
- Backup + restore verified in practice; staging HTTPS (RC1 conditions from the documentation).
- A profile view privacy regression test (A01).
- E2EE — missing; a plan exists, but communication must not suggest end-to-end encryption.
- Env-dependent features (GIF, Web Push, SMTP, OAuth, translations, passkeys) require configuration; the interface should communicate this as a product (A06), and the beta invite-only checklists are unchecked.

**UX gaps:**
- A discoverable entry point to groups (not found in navigation).
- Onboarding leading a new user through dozens of sections to first value (A09).
- An end-of-feed state and an explanation of the empty Following tab (A23).
- A post picker for collections (A11), a numeric character counter (A14), a clear exit from composer fullscreen (A15).
- Settings section URLs (A12).

**Optional ideas (P4, not defects):**
- A “simple” interface mode hiding experimental modules for new accounts.
- A profile completeness indicator instead of empty sections on the profile.
- Shortcuts and the palette generated from one section registry (removes A24/A25 for good).

---

## 13. Recommended visual direction

Direction: a light, calm, “paper” social interface with density close to X/Bluesky, with incommon's own identity (logo, name, community features), without copying branding. Concrete tokens — a continuation of the current system, closing the inconsistencies from section 9:

### Colors
- Page background: `#F7F8FA`; surface/card: `#FFFFFF`; sidebar: `#F2F3F5`; surface hover: `#F0F3F7`.
- Main text: `#101828`; secondary text: `#667085` (verify AA contrast on `#F2F3F5` for small sizes; if needed darken to `#5B6B7A`).
- Accent: `#149BF3`, accent hover: `#0788DB`. One accent across the whole UI; accent personalization changes the `--primary` token globally, never individual buttons (A13).
- Border: `#E8EAED`; light border: `#F0F1F3`.
- Dark theme as an option: graphites `#15181D` / `#191D23` / `#1D2128`, the same accent; no pure black.

### Typography
- Inter/system sans. Base 15 px / line-height 1.45, weight 400.
- Navigation 15 px / 500; secondary text 13 px / 400; card headings 17 px / 600; page headings 20–22 px / 650.
- A ban on arbitrary sizes outside the 12/13/15/17/20/22 scale; `font-semibold` only for headings and names, not for content.

### Layout and spacing
- Grid 100% of the viewport: sidebar `clamp(240px,17vw,320px)`, content `minmax(0,1fr)` with a text column of max. 820 px, rail `clamp(300px,23vw,420px)` from xl; gap 20–28 px.
- Rail hidden in task views (Messages, Settings, composer fullscreen).
- Spacing scale 4/8/12/16/20/24; card padding 16–20 px.

### Components
- Radii: cards 14 px, inputs 10 px, dropdowns 12 px, pills only: the main Post button, mobile navigation, badges, avatars.
- Card shadow as one token: `0 2px 6px rgba(16,24,40,.035)`; a ban on inline `rgba` in components.
- Outline icons 20 px (navigation), 18 px (post actions), consistent stroke thickness; every icon button has an `aria-label` and a tooltip.
- Buttons: primary pill blue, secondary outline, destructive red and separated in menus.
- Z-index scale as tokens: content 0, sticky 10, dropdown 20, mini window 30, modal 40, fullscreen 60, video 70.
- Focus: a visible 2 px ring in the accent color with an offset, on every interactive element (WCAG 2.4.7).
- Transitions 150–200 ms, respecting `prefers-reduced-motion`.

### Benchmark (quality, not copying)
- X/Bluesky: feed density, one action row, a compact composer.
- Discord: messages master–detail, section grouping.
- Linear/Notion: a command palette without duplicates, settings with sub-navigation and URLs.
- incommon keeps its own distinguishing features (Common Ground, Time Capsule, Ask Me), but as features discovered gradually, not a catalog at the start.


---

## 14. List of changes by priority

Priorities: **P0** critical (blocks use or risks data/privacy loss), **P1** serious functional and UX, **P2** significant visual and usability, **P3** minor and polish, **P4** optional. Difficulty: S (small), M (medium), L (large).

| ID | Priority | Location | Problem | Why | Solution | Difficulty |
|---|---|---|---|---|---|---|
| A01 | P0 | /profile (View as) | Preview shows the email despite “Only me”, Edit profile and private tabs | The user cannot verify privacy; risk of email disclosure | Server-side public view from a filtered DTO, hide owner actions, regression test | M |
| A02 | P1 | /messages/[id] | Thread does not open, panel stays on “Select a conversation” | The messenger's core function unavailable | Fix thread loading/deep link, skeleton and error with retry, E2E | M |
| A03 | P1 | /search | “No posts found” for a phrase present in the feed and hashtag | A false zero results destroys content discovery | Normalization/index/quotes, search tests | M |
| A04 | P1 | /drafts | Duplicate drafts, ISO timestamp as content, false dates | The user loses track of their work | One autosave (upsert), deduplication, readable date | S |
| A05 | P1 | /settings | Username empty, placeholders pose as values | Risk of overwriting data, a misleading form | Prefill from the account, marked placeholders | S |
| A06 | P1 | /live | Message with environment variable names | A leak of the insides, no guidance for the user | A product message, details only in admin/logs | S |
| A07 | P1 | global navigation | Active item wrong on 7 routes, missing on /personalize | Loss of sense of place, no aria-current | Route→item mapping, aria-current, mapping test | M |
| A08 | P2 | globally, /live | Old content under a new URL, full-screen “Checking your session” | No transition progress signal | Skeleton in main, title immediately, session message only without a session | M |
| A09 | P2 | information architecture | Dozens of sections, Common/Common Ground/Projects duplicates | Features undiscoverable, overwhelming | Grouping into areas, one entry point, beta flags | M |
| A10 | P2 | Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule, Notifications | Creation form before the content list | The user gets a form instead of content | List first, creation in a modal | S |
| A11 | P2 | /bookmarks | Adding to a collection requires a manual Post ID | An internal identifier in the UI | A post picker with search | S |
| A12 | P2 | /settings | One giant page, sticky covers content | Settings cannot be found or linked | Subpages/tabs with URLs, sticky offset | M |
| A13 | P2 | /settings, personalization | Contradictory toggle, theme and accent states | Settings do not describe reality | One state model, hide unavailable sections | S |
| A14 | P2 | composer | Empty surface, icons without labels, no character count, Escape does not close Options | The most important action is unreadable | Auto-height, tooltips/aria, x/limit counter, Escape | S |
| A15 | P2 | composer fullscreen | Text stuck to the top, no max-width and no clear X | Lines too long, exit not obvious | 720 px column, toolbar next to the column, visible X | S |
| A16 | P2 | post “…” menu | 8 items overlap the composer/Post, no grouping | Risk of an accidental click | Flip/shift collisions, action grouping | S |
| A17 | P2 | right rail | Search poses as an input, inconsistent Trending, rail in task views | A misleading affordance, wasted width | A real input, one trends threshold, hide the rail | S |
| A18 | P2 | /messages | No master–detail, hover-only actions, 5 filters with 1 conversation | The messenger unusable without a mouse | Master–detail, keyboard/touch actions | M |
| A19 | P2 | chat mini window | Text actions always visible, Feedback overlaps the mini window | Floating element collisions | Icons with tooltips, a Feedback exclusion zone | S |
| A20 | P2 | /explore | Empty sections, Trending duplication, 11 tiles without priority | Noise instead of discovery | Hide empty ones, one Trending, hierarchy | S |
| A21 | P2 | /search | Two tab systems, “Search 2.0”, header under sticky | Inconsistency and jargon | One tab system, a product name, offset | S |
| A22 | P2 | /notifications | Settings before the list, two empty messages | Content pushed away, redundancy | List first, one empty state | S |
| A23 | P3 | feed | Views 0 on a liked post, quote without a card, no end of feed, Following = For you | Minor trust inconsistencies | Counter min. 1, quote card, end of feed, empty-tab explanation | S |
| A24 | P3 | Ctrl+K palette | Actions duplicates, truncated list, no Stories/Groups | The productivity tool incomplete | Deduplication, scrolling, complete sections | S |
| A25 | P3 | shortcuts | g+m = Messages and Media at once | Non-deterministic behavior | Unique assignments from one registry | S |
| A26 | P3 | microcopy/i18n | “Search 2.0”, “server mail”, raw UA/IP, Polish errors, native Polish dates with an English UI | A prototype impression | Product names, Intl in the UI language, pluralization | S |
| A27 | P3 | accessibility | Weak focus, nested links, wrong labels, raw IDs, pale disabled | WCAG 2.2 AA: 1.4.3, 2.4.7, 4.1.2 | Focus ring, one interactive element, labels, names instead of IDs | M |
| A28 | P3 | /studio | Empty chart without axes, activity range up to yesterday | Data without context | Axes/units or a no-data message, range up to today | S |
| A29 | P3 | profile, personalization | White bars, inconsistent avatar, different radii/shadows, mixed hex, “Show on map” on by default | Minor inconsistencies, a privacy decision made for the user | One avatar component, tokens, map opt-in | S |

P4 items (optional, outside the findings table): a simple mode for new accounts, a profile completeness indicator, a section registry generating navigation/palette/shortcuts.

---

## 15. Fix implementation plan

Phases in dependency order; no phase adds new modules.

**Phase 0 — security and truth about state (P0/P1).**
A01 (public view + regression test), A05 (prefill), A06 (product message), A13 (one settings state model). Exit criterion: privacy test green, settings describe reality.

**Phase 1 — core paths (P1).**
A02 (message thread + E2E), A03 (search + tests), A04 (drafts), A07 (navigation mapping). Criterion: E2E scenarios for messages, search and drafts run on a live database.

**Phase 2 — verification and infrastructure.**
Unblocking CI (billing), running the 204 Playwright tests, `verify:all` with Docker, backup+restore, staging HTTPS, Lighthouse measurement. Criterion: green CI on master, an E2E report with artifacts.

**Phase 3 — information architecture and density (P2).**
A09 (section grouping, flags), A10 (list first), A12 (settings with URLs), A17–A22 (rail, messages master–detail, explore, search, notifications), A08 (transition skeletons), A11 (picker). Criterion: every feature has one entry point; forms do not precede content.

**Phase 4 — composer and post (P2).**
A14, A15, A16. Criterion: a compact composer with a counter, fullscreen with a 720 px column, a menu without collisions.

**Phase 5 — polish (P3).**
A23–A29, radius/shadow/z-index tokens, a grep audit in CI, microcopy and pluralization, accessibility (focus, labels, contrast). Criterion: no arbitrary values outside tokens, focus visible everywhere.

**Phase 6 — responsiveness and release.**
Viewport tests 3440×1440 … 320×568 and Chromium/Firefox/WebKit browsers, tests with a screen reader and 200% zoom, an invite-only beta with a checked-off checklist, communication of limitations (no E2EE, env features). Criterion: readiness for external testing, not immediately for a public release.

---

## 16. Scope of tests performed

**Environment:** `http://localhost:3001`, logged-in session, viewport 1534×847, December 14, 2026 20:42–20:57 CET, read-only mode (nothing published, sent, deleted or saved). English language, with a Polish test and a return to English.

**Visited pages and elements:**
- Home (feed, tabs, composer, Options, composer fullscreen, post “…” menu)
- Explore, Search (with a query), Notifications
- Messages (list, thread opening attempt, mini window, “Open full conversation”)
- Bookmarks (collections), Drafts
- Profile, “View as someone else”, followers/following
- Settings — all sections, including Edit profile, privacy, personalization
- Friends, Live, Daily, Projects
- Common (all tabs), Common Ground, Media, Personalize
- Events, Local, Spaces, Feeds, Boards, Studio, Time Capsule, Ask Me
- Post detail
- Feedback and Shortcuts dialogs (Escape), “More” menu, Ctrl+K palette, keyboard shortcuts, right rail (Search, Trending, recommendations)
- Browser Back navigation, switching the language to Polish and back to English

**Code and documentation review:** route definitions (public, auth, logged-in, admin 14 tabs, server-side share/embed/sitemap/health), style statistics (hex, radii, shadows, typography, aria, z-index), implementation status, roadmap, verification and beta readiness documentation.

**User paths performed (read-only):** browsing the feed and a post, attempting to open a conversation, searching a phrase, browsing drafts, previewing the profile as someone else, browsing settings, opening dialogs and the palette, navigating between sections and Back.

---

## 17. Unverified elements

The following elements were not checked; the reasons are given directly, without replacing them with assumptions:

- **Responsiveness and mobile version** — the audit tool did not allow changing the viewport; no size from the 3440×1440 … 320×568 list was tested. Responsiveness and mobile scores were deliberately not given.
- **Browser console and network traffic** — unavailable; console errors, failed requests and query duplicates were neither found nor ruled out.
- **Story viewer** — no stories to open in the audit session.
- **Thread and group fullscreen** — the message thread does not open (A02), and groups were not found in navigation; composer fullscreen was checked, thread/group was not.
- **Write actions** — publishing a post, sending a message, deleting, saving settings and profile were excluded by the read-only audit ban; their behavior after saving (persistence, data refresh) is unverified.
- **Manual dark theme** — not toggled; only the auto-theme inconsistency was checked (A13).
- **Performance metrics** — Lighthouse/Web Vitals unmeasured; the performance assessment is perceived, not measured.
- **Pages not visited in the browser:** landing `/`, `/changelog`, `/help`, auth screens (login/register/forgot/reset), `users/$id`, `users/by-username/$username`, `tags/$tag`, `onboarding`, `status`, the admin panel (14 tabs), share/embed. Their existence was confirmed in code; appearance and behavior were not assessed.
- **Screen reader and 200% zoom** — not tested; accessibility findings are limited to observation and code.
- **Firefox/WebKit browsers** — the audit was performed in one browser; cross-browser compatibility is unverified.

---

*The report was prepared solely on the basis of observations from the browser audit and a review of the code and documentation. Recommendations are marked as recommendations; facts as facts. No finding was invented to increase the number of items.*

---

## Implementation tracking — Phase 0+1 (2026-12-14)

Statuses: OPEN / IN PROGRESS / IMPLEMENTED / VERIFIED / PARTIALLY VERIFIED / BLOCKED. Live browser verification was not possible in the implementation environment (no DB/Docker/session), so fixes are marked PARTIALLY VERIFIED (unit/integration logic tests + build), not VERIFIED. GitHub Actions CI is still blocked by account billing (failed payments / spending limit) — the cause is on the owner's account side, not the workflow; limits were not bypassed.

| ID | Status | Root cause | Solution | Tests |
|---|---|---|---|---|
| A01 | PARTIALLY VERIFIED | Preview was local state affecting only the guestbook; the page rendered the owner DTO with private details, Edit and Bookmarks. The API did not send the email to another user, but the preview was not a public representation; additionally profileMeta returned a hidden guestbook/token, followers without a visibility gate | Server-side previewAsOther mode (downgrade-only) in user.profile/followers, social.profileMeta/listHighlights; applyProfilePrivacy as a hard API gate; preview without owner controls, no flash (skeleton) | API user-profile-privacy + account: owner/other/preview/anonymous; API total 213/213 |
| A02 | PARTIALLY VERIFIED | messages.tsx was the parent layout of the thread route without an <Outlet/> — the thread matched the URL but never rendered | Rename to messages.index.tsx (thread sibling), two-pane desktop, message error+retry, skeleton, drafts keyed per conversation | messages-routing on the real route tree (deep link, click, back/forward, draft isolation); web 228/228 |
| A03 | PARTIALLY VERIFIED | Only content contains: no diacritics, author/link unsearchable, #tag caught prefixes; searchAll hid published scheduled posts and did not filter visibility; the all panel did not render posts/people; no debounce | lib/search.ts: Polish folding, AND tokens, phrases, whole #tag, from:@user, author+link+alt; privacy filters in the DB; debounce, keys per term, sections in all | search.test.ts 9 + search-query 6; API 213/213 |
| A04 | PARTIALLY VERIFIED | Legacy: text and timestamp under separate keys, listing scanned a prefix, so :updated became a draft with ISO as content; autosave on mount bumped updatedAt | One JSON record per account+context, upsert by a stable key, no empty drafts, legacy adopted/grouped without deletion, localized dates, options/attachments saved | drafts.test.ts 10 |
| A05 | PARTIALLY VERIFIED | The form took defaultValues from the session and never refreshed; empty additional session fields = empty Username, saving could clear data | Source of truth trpc.user.profile, prefill once and never on dirty, block until loaded, aria validation, Cancel, invalidation after save; similar forms fixed | profile-form.test.ts |
| A06 | PARTIALLY VERIFIED | The dictionary text contained env names and an operator path; forms rendered without configuration | A localized unavailable state with retry and a move to messages, without forms; server/admin diagnostics | check-i18n clean, build |
| A07 | PARTIALLY VERIFIED | Every route manually passed activePage, many incorrectly | Central lib/navigation.ts for all routes, activity from pathname, aria-current, expanded More, mobile More sheet | navigation.test.ts (all routes) |
| A13 | PARTIALLY VERIFIED | Defaults before loading, personalization suppression silently blocked saved values, the shell applied once, mirrors without account scope | No toggles before loading, dependent ones disabled, rollback on save error, a suppression note + Save removes it, auto-theme timer, one accent path, syncAccountScope | quiet/preferences/passkey-state tests |

Remaining limitations: preview of onlyMe/friends posts in tabs (post.list without a preview mode — not a leak, preview fidelity); search/suggestions followerCount without a visibility gate; search on a limited candidate window (target: an index/unaccent in the DB); legacy drafts not assigned to an account (not deleted); the Live status endpoint returns configuration flags (not displayed); new More items outside the hiddenModules Personalize enum. The remaining audit findings (A08-A12, A14-A29) remain OPEN for the next phases.

---

## Implementation tracking — stabilization A08–A29 + C01–C15 (2026-12-14)

An addendum to the original report (the content above unchanged). Base: master
`7720889`, locally HEAD `dec23ca`; the stabilization package is 107 changed
files in the working tree, without a commit and without a push (owner's decision).
Full report: `FINAL_QA_REPORT.md`; work progress: `QA_PROGRESS.md`.

Statuses as in phase 0+1: fixes are **PARTIALLY VERIFIED / UNIT VERIFIED**
(unit/integration logic tests + build), **not** “browser verified” —
in the implementation environment there was no live render of the logged-in application,
Docker/Postgres/Redis or Playwright browsers (chromium headless
shell 1255 installed, 1259 required; no firefox/webkit). The user's database
deliberately unused. GitHub Actions CI still blocked by the owner's account
billing; limits were not bypassed. E2EE still missing (only the plan
`docs/e2ee-plan.md`).

### A08–A29

| ID | Status | Solution (summary) |
|---|---|---|
| A08 | PARTIALLY VERIFIED | Transition skeleton after 120 ms, title immediately, end of full-screen “checking session” |
| A09 | PARTIALLY VERIFIED | Explore groups Community/Create & collect/Every day with descriptions, one entry point; More in the shell still flat (limitation) |
| A10 | PARTIALLY VERIFIED | List first + create disclosure: Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule, Notifications |
| A11 | PARTIALLY VERIFIED | Post picker instead of Post ID (also Boards) |
| A12 | PARTIALLY VERIFIED | Settings: tab in the URL `?section=`, sticky sub-navigation, panels mounted |
| A14 | PARTIALLY VERIFIED | Composer: auto-height, x/limit counter, labels, Options Escape + focus |
| A15 | PARTIALLY VERIFIED | Composer fullscreen 720 px + X |
| A16 | PARTIALLY VERIFIED | Post menu: grouping, separators, collision handling |
| A17 | PARTIALLY VERIFIED | Rail: a real search input with suggestions, a shared trends threshold ≥2, rail hidden in messages/settings |
| A18 | PARTIALLY VERIFIED | Messages: wider master–detail, actions in the “…” menu, collapsible filters |
| A19 | PARTIALLY VERIFIED | Mini-chat: hover/focus actions; Feedback moves away from the mini window |
| A20 | PARTIALLY VERIFIED | Explore: posts first, empty sections hidden, end of trending duplication on xl |
| A21 | PARTIALLY VERIFIED | Search: one tab system, end of “Search 2.0”, scroll-mt |
| A22 | PARTIALLY VERIFIED | Notifications: list first |
| A23 | PARTIALLY VERIFIED | Feed: views min. 1, compact counters, quote card, end of feed, Following hint, optimistic rollback, fast-click guard |
| A24 | PARTIALLY VERIFIED | Palette: full index of 26 sections + Stories + Groups, deduplication, grouping, empty state |
| A25 | PARTIALLY VERIFIED | Shortcut registry: g+m only Messages, Media g+i, input/IME guard, conflict validation |
| A26 | PARTIALLY VERIFIED | End of 2.0/3.0/server mail jargon in 6 languages, formatting utilities, pluralization matrix, relative time boundaries, device names instead of UA/IP |
| A27 | PARTIALLY VERIFIED | Focus halo, disabled contrast, reduced motion, post time link, Journal labels |
| A28 | PARTIALLY VERIFIED | Studio chart: axes, range, empty state |
| A29 | PARTIALLY VERIFIED | “Show on map” opt-in off, empty cards hidden, one avatar, canonical hex |

A01–A07 and A13 remain PARTIALLY VERIFIED from phase 0+1 (table above);
regressions covered by the full final test suites.

Design system in this package: status/elevated/text-muted/
border-strong/scrim tokens, text-secondary contrast `#5F6B7A` ≥ 4.87:1,
typography/spacing/radius/icon/motion/breakpoint scales, new primitives
Select/Switch/Radio/Badge/Avatar/Tabs/Alert/IconButton (not yet
adopted by pages), unification of existing ones, global responsiveness
(overflow-x clip, dvh, safe-area, 16 px mobile input),
`docs/design-system.md` rewritten.

### C01–C15 (new defects found during stabilization, fixed)

| ID | Status | Defect → fix |
|---|---|---|
| C01 (P1) | PARTIALLY VERIFIED | Scheduled posts leaking via notifications → notifications on publication, idempotent |
| C02 (P1) | PARTIALLY VERIFIED | Followers/following lists of a private account readable → privacy gate |
| C03 | PARTIALLY VERIFIED | newSince counted private authors → privacy filter |
| C04 | PARTIALLY VERIFIED | Toggle race P2002/P2025 ended in 500 → idempotent operations |
| C05 | PARTIALLY VERIFIED | No transactions → edit/pin/block/follow-accept transactions |
| C06 | PARTIALLY VERIFIED | createCollection masked errors → errors propagated |
| C07 | PARTIALLY VERIFIED | Channel viewCount grew on 5 s polling → deduper with TTL |
| C08 | PARTIALLY VERIFIED | Feed nextCursor null on an empty filtered page → correct cursor |
| C09 | PARTIALLY VERIFIED | Unstable pagination → tiebreakers (chat/likers/followers/editHistory/replies cap 500) |
| C10 | PARTIALLY VERIFIED | authorStats: wrong time zone → correct |
| C11 | PARTIALLY VERIFIED | likers.isFollowing and safety.state hardcoded false → real state |
| C12 | PARTIALLY VERIFIED | React Query retrying 4xx + raw English toasts → no 4xx retry, localized toasts |
| C13 | PARTIALLY VERIFIED | reconcileMessages: wrong order → correct |
| C14 | PARTIALLY VERIFIED | Auth handler: stale content-length/host → refreshed |
| C15 | PARTIALLY VERIFIED | SSE EventSource never closed after the last listener → grace close 5 s (coordinator integration) |

### Final tests and limitations

- Web vitest **388/388** (39 files; baseline 336), API **236/236**
  (baseline 221), vite build OK, check-i18n clean.
- E2E **not run**: Playwright `--list` 204 tests / 12 files; wrapper
  exit 2 (`localhost:3001` ECONNREFUSED); chromium 1255 vs required 1259;
  no firefox/webkit, Docker/Postgres/Redis. Commands:
  `pnpm exec playwright install chromium firefox webkit`;
  `docker compose -f docker-compose.test.yml --profile app up -d --build`;
  `E2E_BASE_URL=http://localhost:3301 pnpm test:e2e`.
- Bundle: baseline dist 4 080 872 B / 122 assets / JS gzip 957 614 B →
  after stabilization 4 120 669 B / 124 assets / JS gzip 967 311 B (the delta
  contains all UI changes).
- Open: 5 s polling despite SSE; unnecessary server dependencies
  `@hono/trpc-server`/`zod` (pnpm + lockfile); autocomplete window 300/500;
  enqueueJob dedupe after done/failed a no-op; dead sinceId; orphaned
  plain-id records (a proposal for a reporting job); primitives not adopted;
  More flat; search dates only extra results; trending threshold 2; no
  live render/viewports/browsers; CI billing; no E2EE; env-dependent
  features.
