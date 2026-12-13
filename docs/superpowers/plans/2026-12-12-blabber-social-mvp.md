# Blabber Social MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Blabber's public landing, real registration and login, protected Home feed, and signed-in user's Profile.

**Architecture:** Keep React, Vite, TanStack Router, the current tRPC/Fastify API, Better Auth, and Neon Postgres. Add the requested screens and a responsive authenticated shell without creating social-post features or fabricated feed content. Keep the existing billing dashboard functional at `/dashboard` while moving its Polar lookup out of the shared auth guard.

**Tech Stack:** React, TypeScript, TanStack Router, Better Auth client, Tailwind CSS, Vitest, React Testing Library, jsdom.

**Spec:** `docs/superpowers/specs/2026-12-12-blabber-social-mvp-design.md`

## Global Constraints

- Keep the existing Better Auth email/password implementation and Neon Postgres database.
- No posts, likes, replies, follows, search, trends, notifications, direct messages, lists, communities, profile editing, avatar uploads, or Neon Auth migration.
- No fake posts, invented users, fabricated activity, or made-up counts to make the feed look populated.
- Do not expose server-only Neon variables to Vite client code.
- Every navigation item and control must have a real destination or behavior; all data-backed views need loading, empty, and error states.
- Keep both light and dark themes usable. The screenshot is light.
- Desktop shell: left navigation, central content, supporting right column. Mobile: one content column and bottom navigation that does not cover content.
- Visual dials: ENERGY 2 / RHYTHM 2 / MOTION 1.

## Review Focus

- Signed-out visitors opening `/home` or `/profile` must reach `/login`; cover in Task 3's route-guard tests.
- Broken or rejected Better Auth sign-up/sign-in must leave an actionable error and allow another attempt; cover in Task 2's form tests.
- A valid signed-in session with a one-word name or punctuation must still produce a readable profile identity and initials; cover in Task 3's profile test.
- Empty Home and Profile must not imply that post publishing or follow features exist; cover with Task 3's empty-state assertions.
- Narrow mobile widths must not overflow and bottom navigation must stay reachable; cover with Task 3's responsive shell test and viewport verification.

---

### Task 1: Add focused frontend test support

**Files:**
- Modify: `apps/web/package.json`
- Create: `apps/web/vitest.config.ts`
- Create: `apps/web/src/test/setup.ts`
- Create: `apps/web/src/test/setup.test.ts`

**Interfaces:**
- Produces: `pnpm --filter web test` runs Vitest in jsdom and loads Testing Library matchers.
- Add web dev dependencies: `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, and `@testing-library/jest-dom`.

- [ ] Add the `test` script and test dependencies to the web package. Configure Vitest in jsdom, resolve the existing `@/` alias, and load the existing Vite plugins needed for TanStack file routes without changing production build behavior.
- [ ] Create `src/test/setup.ts` to load `@testing-library/jest-dom/vitest` and configure Vitest to use it.
- [ ] Add the DOM smoke test `web test environment provides document` and assert that `document.body` exists.
- [ ] Run `pnpm --filter web test -- src/test/setup.test.ts`; expected: one passing test and no config warnings. This task establishes test infrastructure before product code changes.

### Task 2: Separate and verify login and registration

**Files:**
- Modify: `apps/web/src/routes/login.tsx`
- Create: `apps/web/src/routes/register.tsx`
- Modify: `apps/web/src/components/sign-in-form.tsx`
- Modify: `apps/web/src/components/sign-up-form.tsx`
- Create: `apps/web/src/components/auth-page-shell.tsx`
- Create: `apps/web/src/components/auth-forms.test.tsx`

**Interfaces:**
- Consumes: the existing `authClient.signIn.email` and `authClient.signUp.email` Better Auth methods.
- Produces: `/login` renders sign-in only; `/register` renders sign-up only; successful flows navigate to `/home`. `AuthPageShell` wraps both auth forms with the Blabber wordmark and theme control.

- [ ] Write tests for `login page shows labeled email and password fields`, `registration page shows labeled name, email, and password fields`, `rejected credentials show an error without navigating`, `successful sign-in navigates to /home`, and `successful sign-up navigates to /home`.
- [ ] Run `pnpm --filter web test -- src/components/auth-forms.test.tsx`; expected: fail because `/register` is unmatched and `/login` initially displays the sign-up form.
- [ ] Implement separate route components, update the auth forms' cross-links and success destinations, and wrap both forms in `AuthPageShell`. Keep labels, validators, pending state, and actionable error feedback.
- [ ] Re-run the targeted test file; expected: all five tests pass.
- [ ] Verify keyboard submission and disabled pending-state behavior in tests using `userEvent`.

### Task 3: Add the protected social shell, Home, and own Profile

**Files:**
- Modify: `apps/web/src/routes/_auth/route.tsx`
- Modify: `apps/web/src/routes/_auth/dashboard.tsx`
- Create: `apps/web/src/components/social-app-shell.tsx`
- Create: `apps/web/src/routes/_auth/home.tsx`
- Create: `apps/web/src/routes/_auth/profile.tsx`
- Create: `apps/web/src/components/social-pages.test.tsx`

**Interfaces:**
- Consumes: the session returned by the existing Better Auth client and the shared `_auth` route context.
- Produces: protected `/home` and `/profile` pages; `SocialAppShell` takes the active destination and page content. Export `getProfileInitials(name: string): string`, using the first alphanumeric character of up to two name parts and `B` when the name contains no letters or numbers. `/dashboard` remains the existing billing page.

- [ ] Write tests for `signed-out users are redirected from protected routes`, `Home shows an honest empty state`, `Profile shows the session user's name and initials for a one-word name`, `punctuation-only names use a readable fallback`, and `social navigation links only to Home and Profile`.
- [ ] Run `pnpm --filter web test -- src/components/social-pages.test.tsx`; expected: fail because the social routes and shell are not implemented.
- [ ] Change the shared `_auth` loader to require only a Better Auth session. Move the existing `customer.state()` lookup into `/dashboard` so Home and Profile do not depend on Polar, while the old billing page keeps working.
- [ ] Implement `SocialAppShell` with desktop left navigation, central content, an informational right area, and a compact mobile bottom nav. Include accessible labels, visible focus, active state, and sufficient bottom content spacing.
- [ ] Implement Home with a clear empty state and no composer, fake feed entries, or nonfunctional actions.
- [ ] Implement Profile from the current user's session only. Generate initials from the user's name, including a one-word-name fallback, and provide a real sign-out action.
- [ ] Re-run the targeted test file; expected: all five tests pass. Also verify the shell has no horizontal overflow at phone width and keeps bottom-nav content reachable.

### Task 4: Build the public landing and assign page-specific shells

**Files:**
- Modify: `apps/web/src/routes/__root.tsx`
- Modify: `apps/web/src/routes/index.tsx`
- Create: `apps/web/src/routes/landing.test.tsx`
- Modify: `apps/web/src/components/header.tsx` only if a remaining route still uses it.
- Modify: `apps/web/src/components/theme-provider.tsx`
- Modify: `apps/web/src/components/mode-toggle.tsx` only if needed to keep the existing labeled theme control usable.

**Interfaces:**
- Consumes: public routes and the existing session client.
- Produces: `/` as a public Blabber landing page with working `/register`, `/login`, and signed-in `/home` links. Remove the generic global header from routes that now own their own shell.

- [ ] Write tests for `landing explains Blabber without unsupported claims`, `create-account CTA links to /register`, `sign-in link opens /login`, and `theme defaults to light while keeping the dark option available`.
- [ ] Run `pnpm --filter web test -- src/routes/landing.test.tsx`; expected: fail because `/` currently renders the API health check.
- [ ] Replace the health-check screen with concise Polish landing copy, working auth links, and a real product preview built from the Home empty state. Use the `blabber` wordmark and no generated logos, photos, fake posts, or unsupported counts.
- [ ] Set `ThemeProvider`'s `defaultTheme` to `light` to match the supplied reference while preserving the working light/dark/system toggle. Keep the labeled theme control reachable from landing, auth, and signed-in page shells.
- [ ] Remove the global header from the root layout so public, auth, and authenticated routes can render the correct page-specific shell. Keep Toaster, theme support, and route providers.
- [ ] Re-run the targeted test file; expected: all four tests pass.

### Task 5: Verify the full app and responsive interactions

**Files:**
- Verify only; fix issues in the files above.

**Interfaces:**
- Consumes: all route, shell, and auth behavior from Tasks 1-4.
- Produces: a passing frontend test suite and monorepo production build.

- [ ] Run `pnpm --filter web test`; expected: every frontend test passes.
- [ ] Run `npm run build`; expected: all Turbo build tasks succeed.
- [ ] Start the server and web app with their package scripts. Verify the landing route returns successfully and `/api/auth/get-session` returns a valid session response without leaking secret values.
- [ ] Click through landing CTAs, login/register cross-links, invalid and valid form states, protected-route redirects, Home/Profile navigation, and sign-out. Verify light and dark themes, keyboard-only navigation, and mobile layouts at narrow phone, tablet, and desktop widths.
- [ ] Check that no client bundle contains `DATABASE_URL`, `AWS_SECRET_ACCESS_KEY`, or `NEON_REALTIME_SECRET`; report only whether each is absent, never print the values.
