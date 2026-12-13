# Blabber social MVP design

## Intent

Turn the existing starter app into the first usable Blabber experience: a public landing page, real sign-up and sign-in, and authenticated Home and Profile pages. The supplied screenshot guides the desktop composition and light social-product feel. This is a focused screen and account-flow release, not a complete Twitter replacement.

## Goals

- Give visitors a clear landing page with working links to register and sign in.
- Keep the existing Better Auth email/password implementation and Neon Postgres database.
- Provide separate `/register` and `/login` routes, preserving validation, pending, and error feedback.
- Protect `/home` and `/profile`, redirect unauthenticated visitors to login, and return them to their requested page after authentication when supported by the current router.
- Show a useful Home feed empty state and the signed-in user's own profile using real session data.
- Use a responsive layout inspired by the screenshot: navigation rail, central content, and a supporting right column on wide screens; simplify to one column and thumb-reachable navigation on phones.
- Keep every navigation item and control functional, accessible, and honest about features that are not in this release.

## Non-goals

- Posts, likes, replies, follows, search, trends, notifications, direct messages, lists, and communities.
- Public profiles for other users, profile editing, avatar uploads, or Neon Auth migration.
- Fake posts, invented users, fabricated activity, or made-up counts to make the feed look populated.
- Replacing the existing app framework, API, auth provider, or database driver.

## Constraints and current state

- The frontend is React, Vite, and TanStack Router. The API uses tRPC and Fastify.
- Better Auth already handles email/password registration, login, sessions, and sign-out. The root route currently renders an API health check; `/login` toggles both forms; `/dashboard` is protected and currently mixes in subscription UI.
- Prisma currently has auth models only. This design does not add social data models or feed endpoints.
- The root route currently renders a global header, while the reference shows an app-specific, three-column social shell. Route layouts need to own the correct public, auth, or signed-in shell.
- The visual reference is the screenshot the user attached in the conversation; it is not stored in the repository. Its relevant direction is captured in the route and visual sections below.
- The app includes light and dark themes. The screenshot is light; keep the theme toggle and ensure both themes remain usable.
- Do not expose server-only Neon variables to Vite client code.

## Approaches considered

1. **Screen-focused MVP, selected by the user.** Build the requested pages and working account flow on the existing stack. Home and Profile use honest empty states and current-user data. This matches the requested scope without pretending social actions exist.
2. **Persistent microblog.** Add Post, Follow, and Like models and APIs, then connect a populated feed. This adds substantial feature scope the user has not requested yet.
3. **Static screen mockup.** Draw the pages without real auth or protected routing. Rejected because the app already has working Better Auth and the user wants the pages to work.

## Experience and route design

### Public landing (`/`)

- Explain Blabber as a place for short posts and personal profiles, without unsupported adoption or performance claims.
- Use a specific CTA to create an account and a secondary sign-in link.
- Show an honest product preview of the actual Home empty state rather than invented posts or stock avatars.
- The landing page remains public. Signed-in visitors can use its link to open Home.

### Registration (`/register`) and login (`/login`)

- Keep email/password authentication through the existing Better Auth client.
- Give each flow its own URL, title, labeled fields, validation errors, pending state, server error feedback, and a link to the other flow.
- On success, navigate to the requested protected destination or `/home`.
- Keep keyboard operation and visible focus styles. Do not use field placeholders as the only labels.

### Home (`/home`)

- Require a session.
- Use the social app shell on desktop, with only implemented destinations such as Home and Profile. Do not show links to unbuilt Twitter features.
- The central column has a clear Home heading and a calm, useful empty state explaining that posts are not available in this first release. No fake composer or action buttons.
- Supporting content must be informational or navigational and must not imply that search, recommendations, or follow actions work.
- Loading, empty, and request-error states remain distinguishable.

### Own profile (`/profile`)

- Require a session and show only the signed-in user's real name and account identity. Use initials as the avatar treatment; do not generate or imply a profile photo.
- Show a clear empty state for posts, since publishing is outside this scope.
- Include a real route back to Home and a working sign-out action.

### Visual direction

- Design Read: social microblog app for people signing up to post and read short updates, using the supplied light desktop social-feed reference, with a restrained editorial interface. Dials: ENERGY 2 / RHYTHM 2 / MOTION 1.
- Palette: neutral white and cool pale grey surfaces, near-black text, and a single clear blue accent for active navigation and primary account actions. Keep contrast readable in both themes.
- Retain the existing Inter Variable font because its compact, familiar UI shapes fit a dense feed and are already loaded by the app.
- Wide screens use the reference's three-zone hierarchy: left navigation, central content, right support area. The post stream remains the visual focal point. Borders separate columns; reserve elevation for floating menus only.
- At widths where the side column no longer fits, remove it. On phones, use a single content column and a compact bottom navigation for Home and Profile, with space reserved so it never covers content.
- Use the wordmark `blabber` as text. No new logo, photography, or profile-photo assets are created.

## Interaction and state rules

- Landing CTA opens `/register`; sign-in link opens `/login`.
- Registration and login submit to existing Better Auth methods, show validation and server errors, and navigate on success.
- Protected routes redirect signed-out visitors to login and return them after sign-in where possible.
- Home and Profile navigation links point only to implemented routes.
- Sign-out clears the session and returns to the landing page.
- Any data-backed view has loading, empty, and error states. No unsourced counts or realistic fake content appear.

## Implementation calls left to the builder

- Reuse the existing route groups and form components where that is simpler than replacing them.
- Preserve `/dashboard` as a redirect or compatibility route to `/home` if it avoids breaking existing links.
- Reuse existing UI primitives and styling tokens; add no dependency unless the current stack cannot support the interaction.
- Confirm which route-tree files are generated before editing; do not hand-edit generated output.
