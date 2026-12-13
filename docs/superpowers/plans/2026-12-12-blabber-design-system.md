# Blabber Design System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the approved Blabber visual system consistently across all product routes and document the implemented tokens and components.

**Architecture:** Keep React, Tailwind, and shared `@blabber/ui` primitives. Define semantic light and dark tokens once, refine shared controls, then restyle the landing, authentication, social, and billing screens without changing their behavior. Use the existing Inter Variable font and add no dependencies or image assets.

**Tech Stack:** React, TypeScript, Tailwind CSS, Vite, TanStack Router, Vitest, React Testing Library, Chrome DevTools Protocol for manual visual verification.

**Spec:** `docs/design-system.md`

## Global Constraints

- Use the six base colors documented in `docs/design-system.md`: Fog `#F5F7FA`, Paper `#FFFFFF`, Ink `#172637`, Slate `#526478`, Tide `#2459C6`, and Rule `#D9E1E9`.
- Keep light theme as the default and preserve working light, dark, and system theme choices.
- Keep Inter Variable; add no font or UI dependency.
- Do not change auth, routing, checkout behavior, or API/data behavior.
- Do not add posts, invented activity, stats, photography, avatars, or unsupported links.
- Preserve keyboard operation, visible focus, contrast, reduced-motion support, and 44px touch targets.
- Update `docs/design-system.md` to reflect the implemented system and final verification.
- Work in the current repository directory. Do not stage or commit changes.

## Review Focus

- A long profile name and email at 320px and 200% zoom remain readable without clipping; verify Profile in Task 5.
- Auth fields with validation errors and pending submit remain distinguishable in both themes; verify auth routes in Task 5.
- The navigation and reading column remain balanced between 720px and 1100px; sweep tablet widths in Task 5.
- Long checkout IDs wrap without forcing horizontal scroll; verify `/success` in Task 5.
- Primary, muted, error, disabled, and focus states preserve text and control contrast in light and dark themes; check token pairs and browser states in Tasks 1 and 5.

---

### Task 1: Establish semantic design tokens

**Files:**
- Modify: `packages/ui/src/styles/globals.css`
- Modify: `apps/web/vitest.config.ts`
- Modify: `docs/design-system.md`
- Create: `apps/web/src/test/design-system.test.ts`

**Interfaces:**
- Consumes: the approved palette and spacing, type, radius, and motion decisions in `docs/design-system.md`.
- Produces: semantic CSS custom properties for both themes, exposed to Tailwind through the existing `@theme inline` block.

- [ ] Add `light and dark themes expose the approved semantic tokens` to `design-system.test.ts`; import the real stylesheet and assert computed light values for background, primary, control border, font, spacing, and radii, then add `.dark` and assert dark background and primary. Set `test.css: true` in Vitest so the stylesheet is processed and applied. Keep expectations as literals from the approved design document.
- [ ] Run `pnpm --filter web exec vitest run src/test/design-system.test.ts`; expected: the test runs with non-empty computed CSS values and fails on the starter colors.
- [ ] Map the six base colors and semantic state tokens to the existing shadcn variables. Add the documented dark equivalents and functional control-border token without changing the Tailwind import pipeline.
- [ ] Re-run the targeted test; expected: all token contract assertions pass.
- [ ] Verify the documented text pairs meet WCAG AA: Ink and Slate on Fog, white on Tide, and light text on the dark surfaces. Verify component boundaries at 3:1 or stronger.

### Task 2: Refine shared primitives and brand wordmark

**Files:**
- Modify: `packages/ui/src/components/button.tsx`
- Modify: `packages/ui/src/components/input.tsx`
- Modify: `packages/ui/src/components/label.tsx`
- Modify: `packages/ui/src/styles/globals.css`
- Create: `apps/web/src/components/brand-wordmark.tsx`
- Modify: `apps/web/src/components/auth-page-shell.tsx`
- Modify: `apps/web/src/components/auth-forms.test.tsx`

**Interfaces:**
- Consumes: Task 1 semantic tokens.
- Produces: `BrandWordmark({ className }: { className?: string })`, a text-only `blabber` mark whose CSS period is decorative and does not change its accessible name; shared button, input, and label styles use the design tokens.

- [ ] Extend `auth-forms.test.tsx` with `auth shell renders the accessible brand wordmark`; find the link named `blabber` and assert it contains `.brand-wordmark`. Run `pnpm --filter web exec vitest run src/components/auth-forms.test.tsx`; expected: this assertion fails because the auth shell still renders plain text.
- [ ] Implement `BrandWordmark({ className }: { className?: string })` as a text-only span with the `brand-wordmark` class. Add the CSS punctuation motif. Refine shared button variants, input borders/focus/error states, and label typography using semantic tokens; preserve existing props and variants.
- [ ] Re-run the focused auth test; expected: the accessible wordmark assertion passes. Run `pnpm --filter web check-types`; expected: pass.

### Task 3: Apply the system to landing, auth, Home, and Profile

**Files:**
- Modify: `apps/web/src/routes/index.tsx`
- Modify: `apps/web/src/routes/_auth/home.tsx`
- Modify: `apps/web/src/routes/_auth/profile.tsx`
- Modify: `apps/web/src/routes/_auth/route.tsx`
- Modify: `apps/web/src/components/home-empty-state.tsx`
- Modify: `apps/web/src/components/loader.tsx`
- Modify: `apps/web/src/components/mode-toggle.tsx`
- Modify: `apps/web/src/components/sign-in-form.tsx`
- Modify: `apps/web/src/components/sign-up-form.tsx`
- Modify: `apps/web/src/components/social-app-shell.tsx`
- Modify: `apps/web/src/components/social-pages.test.tsx`
- Modify: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: Task 1 semantic tokens and Task 2 `BrandWordmark` and shared controls.
- Produces: a consistent public, auth, and authenticated visual hierarchy with unchanged route and session behavior.

- [ ] Add `landing uses the shared brand wordmark` and `social shell uses the shared brand wordmark` assertions to the existing route tests. Each assertion finds a link named `blabber` and verifies it contains `.brand-wordmark`; expected: fail before those shells consume `BrandWordmark`.
- [ ] Reuse `BrandWordmark` in public, auth, and social shells. Restyle the landing around its real Home preview, the forms around consistent field rhythm, and the Home/Profile content around the approved surface, spacing, and typography tokens.
- [ ] Restyle loading, error, empty, active-navigation, theme-menu, and sign-out states with visible keyboard focus and the same light/dark hierarchy. Do not change their actions or copy except where required for visual fit.
- [ ] Re-run `pnpm --filter web exec vitest run src/components/auth-forms.test.tsx src/components/social-pages.test.tsx src/routes/landing.test.tsx`; expected: all assertions pass and existing auth/navigation behavior remains unchanged.

### Task 4: Bring billing and payment confirmation into the same system

**Files:**
- Modify: `apps/web/src/routes/_auth/dashboard.tsx`
- Modify: `apps/web/src/routes/success.tsx`
- Modify: `apps/web/src/components/header.tsx`
- Modify: `apps/web/src/components/user-menu.tsx`
- Modify: `apps/web/src/components/social-pages.test.tsx`

**Interfaces:**
- Consumes: Tasks 1-3 tokens, shared controls, and wordmark.
- Produces: `/dashboard` and `/success` use the same visual language without changing billing, customer-state, or navigation behavior.

- [ ] Extend `keeps billing navigation available on the existing dashboard` to assert the home link contains `.brand-wordmark` and the current free-plan CTA remains visible. Extend `provides a dashboard destination after payment success` with a 180-character identifier and assert its paragraph has `break-all` while the link still targets `/dashboard`. Run `pnpm --filter web exec vitest run src/components/social-pages.test.tsx`; expected: the new wordmark and wrapping assertions fail before updating the route components.
- [ ] Restyle the dashboard header and subscription states, the user menu, and the success page using the shared tokens and control variants. Make the checkout identifier wrap within the content width.
- [ ] Re-run `pnpm --filter web exec vitest run src/components/social-pages.test.tsx`; expected: the new wordmark and wrapping assertions pass and the existing dashboard retry, subscription-state, and sign-out tests remain green.

### Task 5: Verify the full design and finalize the documentation

**Files:**
- Modify: `docs/design-system.md`
- Verify only: all routes and shared UI above.

**Interfaces:**
- Consumes: the complete visual system and routes from Tasks 1-4.
- Produces: a documented, responsive system with evidence across themes, viewport widths, and existing interactions.

- [ ] Run `pnpm --filter web test`; expected: all frontend tests pass.
- [ ] Run `pnpm --filter web check-types`; expected: pass.
- [ ] Run `npm run build`; expected: every Turbo build task succeeds.
- [ ] Run the app and inspect `/`, `/login`, `/register`, `/home`, `/profile`, `/dashboard`, and `/success` in light and dark themes. Exercise auth validation, keyboard navigation, theme selection, current-route navigation, sign-out, dashboard retry/actions, and return-to-dashboard.
- [ ] Check narrow phone, tablet, and desktop sizes at 320, 375, 768, 1024, 1280, and 1440px; verify no horizontal overflow, no clipped text, 44px touch targets, and unobscured bottom navigation. Include the long-profile and long-checkout-ID cases from Review Focus.
- [ ] Recalculate all used text and control-boundary contrast pairs. Confirm reduced-motion styles remain active.
- [ ] Update `docs/design-system.md` from proposal to implemented reference, including final token values, actual responsive rules, component decisions, and the verification performed. Do not claim unmeasured performance or conformance beyond checked pairs.
