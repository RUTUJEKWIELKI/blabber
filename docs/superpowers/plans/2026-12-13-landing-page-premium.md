# Premium Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the landing page (`/`) into a polished, "big-budget" page: large typography, a live preview of the real app UI, feature and step sections, smooth content reveal on scroll, with no new dependencies, images, and no change to how sign-in works.

**Architecture:** The page is composed of small, single-responsibility components in `apps/web/src/components/landing/`, composed in the existing route `apps/web/src/routes/index.tsx`. The look is built exclusively from the existing semantic tokens from `packages/ui/src/styles/globals.css` and `@blabber/ui` primitives. Deliberately no icons: meaning is carried by typography and real app components (reason above). Reveal animations are pure CSS + one small hook on `IntersectionObserver`; the product preview is real app components (`HomeEmptyState`), not a static image or fictional posts.

**Tech Stack:** React, TypeScript, Tailwind CSS 4, TanStack Router, Vitest + React Testing Library.

**Spec:** `docs/design-system.md` (sections: Colors and tokens, Typography, Responsive layouts, Landing, System principles)

**Design Read:** Reading this as: a public microblog page for new users, in a calm editorial language from the existing incommon tokens, dial **ENERGY 2 / RHYTHM 2 / MOTION 2** (raising MOTION from 1 to 2 only for the landing page, at the explicit request for a "mega polished" effect; Task 6 updates `docs/design-system.md` so the documentation does not lie).

Reasons for the visual decisions (one sentence each):

- Large H1 typography: one focal point per screen, hierarchy does the work decorations usually do.
- The primary-colored dot in the H1 and wordmark: the page's only identity motif, it comes from the existing brand mark (`brand-wordmark`), it is not added as an ornament.
- Preview from real components: the user sees the real UI, not a dummy or fictional posts.
- One shadow only on the preview: the preview is the only element above the page surface, the rest stays flat.
- Inter Variable unchanged: the existing choice documented in `docs/design-system.md` for long-text readability, not this project's default choice.
- No icons in the hero and feature section: text and typography carry the meaning, an icon library does not pretend to be content.
- No background pattern and no blur in the header: surfaces stay flat and consistent with the system, decoration does not replace composition.

## Global Constraints

- Palette exclusively from `docs/design-system.md`: background `#F5F7FA`, card `#FFFFFF`, text `#172637`, secondary text `#526478`, action `#2459C6`, separator `#D9E1E9` (dark theme: `#111A24` / `#1A2735` / `#EDF3F9` / `#AFC0D0` / `#91B5FF` / `#74869A`).
- Only Inter Variable; no new fonts, dependencies, images, photos or avatars.
- The landing page remains in Polish (`<main lang="pl">`); the existing exact texts survive: H1 `Krótkie wpisy. Własny profil.`, the phrase `Publikowanie wpisów nie jest jeszcze dostępne`.
- Zero fictional content: no statistics, testimonials, "client" logotypes, example posts or user numbers. The profile preview is marked as a preview, with the `@twoja_nazwa` placeholder.
- Landing container `max-w-6xl`, inner margins `px-5 sm:px-8`; controls min. 44px (`min-h-11`), visible focus (`focus-visible:outline-2 … outline-ring`), AA contrast in both themes.
- Motion only as a one-time reveal of whole sections on scroll (aim: directing attention to a new section, no loops and no per-card stagger) and hover/focus states; full respect for `prefers-reduced-motion` (content visible immediately, no transforms). When JavaScript is disabled, section content is visible immediately (`@media (scripting: enabled)` for the hidden state).
- Landing header: full `bg-background` background with a bottom border, no blur (glass has no hierarchical purpose here) and no shadow. On screens below `md`, navigation anchors are hidden (`hidden md:flex`) so the header fits in 320px; the wordmark, theme toggle and CTA remain.
- Accent (primary) only in: the main CTA, the H1/wordmark dot and the final section button. Step numbers and section titles are in the primary text color.
- The "Przejdź do treści" link as the first page element (visible on focus), target `#tresc` on `<main>`.
- Preserved session behavior: a signed-in user sees the "Otwórz Home" CTA → `/home`, a signed-out one "Utwórz konto" → `/register`; the pending state shows `Sprawdzamy status konta.`
- Work in the current repo directory. Do not stage or commit changes (the convention of previous plans in `docs/superpowers/plans/`).

## Review Focus

- A signed-in user while the session is loading (`isPending`) does not briefly see the wrong CTA; expected: the `Sprawdzamy status konta.` status and the CTA only after the session resolves — test in Task 3.
- 320px screen and 200% zoom: hero, preview and feature grid do not cause horizontal scrolling, long Polish words wrap — verification in Task 6 (list of widths).
- `prefers-reduced-motion: reduce`: sections are not hidden before revealing and do not animate transforms — test in Task 1.
- Dark theme: the product preview, sticky header and large CTA button keep contrast and visible focus — token check in Tasks 2–3, visually in Task 6.
- Ban on fictional content: no string on the page promises a feature that does not exist (publishing marked as unavailable) — guard test in Task 4.
- Session fetch error on the landing page: the page does not hang on the loading status and does not show the wrong CTA; expected: after an error, `useSession` behaves like signed out (registration CTA) — case in the Task 3 test.

---

### Task 1: The `Reveal` primitive and motion classes in CSS

**Files:**
- Create: `apps/web/src/components/landing/reveal.tsx`
- Modify: `packages/ui/src/styles/globals.css` (the `@layer components` block, next to `.brand-wordmark`)
- Test: `apps/web/src/routes/landing.test.tsx` (new `describe("landing reveal motion", …)` block)

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `Reveal({ children, className, delayMs = 0 }: { children: ReactNode; className?: string; delayMs?: number })` — renders `<div data-reveal className="reveal …">`; after entering the viewport it adds the `is-visible` class. When `IntersectionObserver` is unavailable or `prefers-reduced-motion` is active, the `is-visible` class is present immediately. Use only once per section (not per card), `delayMs` defaults to 0 and is not used on this page's MVP outside the hero.

- [ ] **Step 1: Write the failing test** — in `landing.test.tsx` add an `IntersectionObserver` mock capturing the callback and a test: the `Reveal` element initially without `is-visible`, after calling the callback with `isIntersecting: true` it has the `is-visible` class; a second test with `matchMedia("(prefers-reduced-motion: reduce)")` returning `matches: true`, the `is-visible` class is present immediately.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "reveal"`
Expected: FAIL — no `Reveal` component.

- [ ] **Step 3: Implement** — `reveal.tsx`: `useRef` + `useEffect` with `IntersectionObserver` (`threshold: 0.15`, `rootMargin: "0px 0px -8% 0px"`), `useState` for visibility, observer cleanup on unmount; `transitionDelay` from `delayMs` only when there is no reduced-motion. In `globals.css` add: `.reveal.is-visible { opacity: 1; transform: none; }` and, covered by the `@media (scripting: enabled)` query, the initial state `.reveal { opacity: 0; transform: translateY(16px); transition: opacity .7s ease, transform .7s cubic-bezier(.22,1,.36,1); }` (without JS the content is visible immediately). In the existing `@media (prefers-reduced-motion: reduce)` block add `.reveal { opacity: 1; transform: none; transition: none; }`. Additionally in the same components block: `::selection { background: var(--primary); color: var(--primary-foreground); }` for the whole web (one rule, themes via tokens).
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "reveal"`
Expected: PASS (both tests).

- [ ] **Step 5: Verify types** — `pnpm --filter web exec tsc --noEmit`; Expected: no errors.

### Task 2: Sticky landing header and footer

**Files:**
- Create: `apps/web/src/components/landing/landing-header.tsx`
- Create: `apps/web/src/components/landing/landing-footer.tsx`
- Modify: `apps/web/src/routes/index.tsx` (replace the current `<header>` with `LandingHeader`, add `LandingFooter` at the bottom; page container unchanged)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `BrandWordmark` from `@/components/brand-wordmark`, `ModeToggle` from `@/components/mode-toggle`, props from Task 3 are not needed here beyond the session flag.
- Produces: `LandingHeader({ isSignedIn }: { isSignedIn: boolean })` — `sticky top-0 z-40 border-b border-border bg-background`; contains the wordmark link with `aria-label` from `BrandWordmark`, `<nav aria-label="Nawigacja landingu" className="hidden md:flex">` with anchors `Funkcje` → `#funkcje`, `Jak to działa` → `#jak-to-dziala`, `Podgląd` → `#podglad`, `ModeToggle`, the `Zaloguj się` link (only when `!isSignedIn`) and the main CTA (`Otwórz Home` → `/home` when signed in, else `Utwórz konto` → `/register`).
- Produces: `LandingFooter()` — `<footer className="border-t">`: wordmark, the sentence `Publikowanie wpisów nie jest jeszcze dostępne.`, links `Zaloguj się` → `/login`, `Utwórz konto` → `/register`, `Home` → `/home`.

- [ ] **Step 1: Write the failing test** — tests: the header shows anchor links with `href` equal to `#funkcje`, `#jak-to-dziala`, `#podglad`; a signed-out user sees `Utwórz konto` and `Zaloguj się` in the header; a signed-in one (session mock as in the existing test) sees `Otwórz Home` and does not see `Zaloguj się`; the footer contains the text about unavailable publishing and the `Home` link.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "header|footer"`
Expected: FAIL — the anchors and footer do not exist.

- [ ] **Step 3: Implement** — both components per the interfaces above; copy button classes from the current hero in `index.tsx` (primary: `bg-primary text-primary-foreground hover:bg-primary/90`, ghost: `hover:bg-muted`), all links `min-h-11 inline-flex items-center` with `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`. `index.tsx`: remove the existing `<header>…</header>` block, keep `<div className="min-h-svh bg-background text-foreground">`, insert `<LandingHeader isSignedIn={Boolean(session)} />` before `<main>`, give `<main>` the attributes `id="tresc" lang="pl"`, add as the first page element the `Przejdź do treści` link → `#tresc` with classes `sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-primary focus:px-4 focus:text-primary-foreground`, and `<LandingFooter />` after `<main>`.
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS — also the existing wordmark, CTA and theme tests.

### Task 3: Hero with large typography and product preview

**Files:**
- Create: `apps/web/src/components/landing/product-preview.tsx`
- Create: `apps/web/src/components/landing/landing-hero.tsx`
- Modify: `apps/web/src/routes/index.tsx` (replace the hero grid with the `<LandingHero isSignedIn={Boolean(session)} isPending={isPending} />` section)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `HomeEmptyState({ compact })` from `@/components/home-empty-state`, `Reveal` from Task 1, the `Link` type from TanStack Router.
- Produces: `ProductPreview()` — a `rounded-panel border border-border bg-card shadow-xl shadow-black/5` card (the only shadow on the page, reason in the section above) without a fake browser window frame: at the top only the visible label `Podgląd aplikacji Incommon`, inside the `Home` heading + `<HomeEmptyState compact />`, below a mini profile card: a circle with the initials `Ty`, the text `Twój profil`, `@twoja_nazwa`, the line `Krótki bio, który ustawisz na profilu.` The whole thing in `<figure aria-label="Podgląd aplikacji Incommon">` with the visible label `Podgląd` (the `#podglad` anchor on the figure).
- Produces: `LandingHero({ isSignedIn, isPending }: { isSignedIn: boolean; isPending: boolean })` - left column: the H1 unchanged (`Krótkie wpisy. Własny profil.`, the last dot as `<span className="text-primary">.</span>`) in the class `text-[clamp(2.75rem,7vw,5.5rem)] font-semibold leading-[1.02] tracking-tight`, the dot in the H1 in the `text-primary` color (a separate span, accessible text unchanged); lede: `Incommon to spokojny mikroblog do krótkich wpisów i własnego profilu. Załóż konto, ustaw nazwę użytkownika i zobacz swój Home. Pusty kanał pokazuje wprost, że wpisów jeszcze nie ma.`; with `isPending`, the text `Sprawdzamy status konta.` with `role="status"` and no button; after resolution: the primary CTA (as in Task 2) + `Zaloguj się` (signed-out only). Under the buttons there is no row of icons or promises: only the text link `Zobacz, jak działa` → `#jak-to-dziala` (visible only for signed-out users, under the main button). Right column: `ProductPreview` wrapped in `Reveal`, and behind it a second, offset, purely decorative card: `absolute inset-0 translate-x-4 translate-y-4 rounded-panel border border-border bg-muted` with `aria-hidden`, parent `relative`. No rotation (in line with the system's flatness).

- [ ] **Step 1: Write the failing test** — tests: the H1 has the dot in a separate element with a class containing `text-primary`; the lede matches `/spokojny mikroblog/`; with `isPending: true` there is a status and no `Utwórz konto` or `Otwórz Home` link; a signed-out user sees both hero CTAs; the `Podgląd aplikacji Incommon` figure contains the text `Your feed is empty` (from `HomeEmptyState`) and `@twoja_nazwa`; an additional test: a `useSession` mock returning `{ data: null, isPending: false }` on a session error shows the registration CTA and does not show the loading status.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "hero|preview"`
Expected: FAIL.

- [ ] **Step 3: Implement** — both components per the interfaces; hero in a `lg:grid-cols-[minmax(0,1.05fr)_minmax(22rem,0.95fr)] lg:items-center gap-12 lg:py-24 py-14 sm:py-20` grid; the hero section background stays clean (`bg-background`): the composition is made by the large typography and preview, with no dot pattern, grid or gradient (a deliberate decision from the reasons above).
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS, including the existing CTA/`lang="pl"` tests.

### Task 4: The "Funkcje" and "Jak to działa" sections (editorial composition, not a card grid)

**Files:**
- Create: `apps/web/src/components/landing/feature-grid.tsx`
- Create: `apps/web/src/components/landing/how-it-works.tsx`
- Modify: `apps/web/src/routes/index.tsx` (insert `<FeatureGrid />` and `<HowItWorks />` between the hero and the footer)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `Reveal` (Task 1), used exactly once per section (not per card or per step).
- Produces: `FeatureGrid()` — a section with `id="funkcje"`, H2 heading `Wszystko, co działa już dziś`. A deliberately asymmetric composition (RHYTHM 2): first a full-size flagship row `Profil, który jest Twój` (H3) with the description "Bio, lokalizacja i link do Twojej strony ustawisz przy zakładaniu konta. Profil pokazuje je od razu po rejestracji." in `lg:grid-cols-[1fr_auto]` with the right column containing just the `@twoja_nazwa` placeholder in a large font; below a `<ul>` list of three rows separated by `border-t`, each: H3 + description, no icons and no cards: `Konto z kompletnym profilem` ("Rejestracja z nazwą użytkownika, datą urodzenia i danymi profilu. Wszystkie pola są wymagane, więc konto jest kompletne od startu."), `Pusty Home, pokazany wprost` ("Kanał pokazuje, że wpisów jeszcze nie ma. Ta sama informacja jest na podglądzie wyżej."), `Jasny, ciemny i systemowy motyw` ("Ten sam spokojny wygląd w jasnej, ciemnej i systemowej wersji aplikacji.").
- Produces: `HowItWorks()` — a section with `id="jak-to-dziala"`, H2 `Jak to działa`, an ordered `<ol>` list of three steps as a timeline, not cards: each step has a top border `border-t-2 border-border pt-4`, the number `01`/`02`/`03` in the primary text color (the accent stays with the CTA), an `md:grid-cols-3` layout with different content widths (the last step narrower, `md:max-w-xs`): `Załóż konto` ("Wypełnij formularz rejestracji. Wszystkie pola są wymagane, więc profil jest kompletny od startu."), `Uzupełnij profil` ("Nazwa użytkownika, bio i lokalizacja pokazują się na Twoim profilu."), `Zobacz Home` ("Publikowanie wpisów nie jest jeszcze dostępne. Home pokazuje to wprost."). The three steps are a real product process (registration, profile, Home), not rounding to a template; that is why the list form is acceptable.

- [ ] **Step 1: Write the failing test** — tests for the sections' existence by the H2 texts and card/step titles; a fiction-ban guard test: `expect(document.body.textContent).not.toMatch(/10\s?000|lorem|testimon/i)` (none of the phrases pinned above contain these words). Test: no section link leads outside the app (`href` does not start with `http`).
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "funkcje|jak to działa"`
Expected: FAIL.

- [ ] **Step 3: Implement** — both components; `Reveal` wraps each section's content once at the start of the section, without `delayMs`. Step numbers: `text-4xl font-semibold text-foreground` (the primary text contrast on the page background is documented in `docs/design-system.md` for both themes).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS.

### Task 5: Large final CTA and page metadata

**Files:**
- Create: `apps/web/src/components/landing/landing-cta.tsx`
- Modify: `apps/web/src/routes/index.tsx` (the exported `landingHead` function, CTA section before the footer)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `Reveal` (Task 1).
- Produces: `LandingCta({ isSignedIn }: { isSignedIn: boolean })` — a section with H2 `Zacznij od własnego profilu.` at size `text-4xl sm:text-5xl lg:text-6xl`, the last dot of the H2 as `<span className="text-primary-foreground">.</span>`; the only CTA is an inverted button `bg-primary-foreground text-primary hover:bg-primary-foreground/90` with the text `Utwórz konto`→`/register` or `Otwórz Home`→`/home` and, as an auxiliary, the `Zaloguj się` link for signed-out users (color `text-primary-foreground`, underlined on hover); section background `bg-primary text-primary-foreground` (a token pair with known contrast from `docs/design-system.md`, verified again in Task 6). The H2 dot is in the `text-primary-foreground` color, because a dot in `text-primary` on a primary background would be invisible.
- Produces: `export function landingHead()` returning `{ meta: [{ title: "Incommon | Krótkie wpisy. Własny profil." }, { name: "description", content: "Incommon to spokojny mikroblog: załóż konto, ustaw profil i zobacz swój Home. Publikowanie wpisów nie jest jeszcze dostępne." }, { property: "og:title", content: "Incommon | Krótkie wpisy. Własny profil." }, { property: "og:description", content: <as above in description> }, { property: "og:type", content: "website" }] }`; `Route.head` points to this function.

- [ ] **Step 1: Write the failing test** — tests: the CTA section shows the H2 and the right button for both session states; a unit test of `landingHead()` imported from `@/routes/index` asserts the exact title/description/og strings above.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "cta|head"`
Expected: FAIL.

- [ ] **Step 3: Implement** — the component and `landingHead` per the interfaces; remove the existing inline `head` from `Route`.
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS.

### Task 6: Vertical quality check, documentation and wrap-up

**Files:**
- Modify: `docs/design-system.md` (the "Responsive layouts → Landing" section and the status at the top of the file)
- Test: the full `apps/web` set (no new test files, unless Task 6 reveals a regression)

**Interfaces:**
- Consumes: the complete landing page from Tasks 1–5.
- Produces: an updated landing page description in `docs/design-system.md`: sticky header with anchors, hero with preview, feature/step/CTA sections, dials ENERGY 2 / RHYTHM 2 / MOTION 2 for the landing page (replacing MOTION 1 only on this page), `Reveal` motion with reduced-motion handling, the click-evidence table from Step 2, no new dependencies and no fictional content.

- [ ] **Step 1: Full automation**

Run: `pnpm --filter web test` and `pnpm --filter web check-types`
Expected: tests green (except the known, earlier wordmark fail in `social-pages.test.tsx`, if it still occurs — record it in the document, do not fix it in this plan); Vite build without errors.

- [ ] **Step 2: Browser check with click evidence** — perform and record in `docs/design-system.md` a table: each interactive landing element separately (wordmark, 3 anchors, theme toggle, `Zaloguj się`, header CTA, hero CTA, the `Zobacz, jak działa` link, footer links, final CTA) gets a row `element → what it really does → result` in both themes; additionally: widths 320, 375, 768, 1024, 1280, 1440 px; 200% zoom at 1280; keyboard Tab/Shift+Tab through the whole page (focus always visible, the "Przejdź do treści" link works); scrolling the whole page (sections reveal once); `prefers-reduced-motion` in DevTools (content visible immediately); no horizontal overflow (`document.documentElement.scrollWidth <= innerWidth`). If the environment has no browser, mark each unchecked row in the table as `NOT VERIFIED` and do not declare in the document that the page was verified in the browser.

- [ ] **Step 3: Budget check (performance)** — from the build result in Step 1, record in the document the size of the `/` route chunk (the `register-*.js` file is not relevant; it is about the `index-*`/routes chunk). Wrap-up requirements: (a) no new package in `apps/web/package.json` or `packages/ui/package.json` relative to the state before the plan (`git diff HEAD -- apps/web/package.json packages/ui/package.json pnpm-workspace.yaml` shows no new dependencies), (b) you report the final home page chunk size in the document; if the build shows the `/` chunk larger than 200 kB gzip, stop and report this before Task 6 Step 4.

- [ ] **Step 4: Document** — add to `docs/design-system.md` the landing section per "Produces" above and the check result from Step 2 (including honestly the list of what could not be verified).

- [ ] **Step 5: Final verification**

Run: `pnpm --filter web test && pnpm --filter web check-types`
Expected: PASS (apart from the known earlier fail, if it occurs).

---

## Order and dependencies

Do the tasks in the order 1 → 2 → 3 → 4 → 5 → 6. Task 1 (Reveal) is consumed by 3, 4 and 5; Tasks 2 and 3 share the `isSignedIn` flag passed from `index.tsx`; Task 6 wraps up the whole and updates the documentation. Each task ends with green tests relevant to it before the next one starts.
