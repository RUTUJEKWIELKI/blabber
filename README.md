# incommon

A calm microblog for short posts and real conversations. Landing page in Polish,
app in English.

## Product features

- Posts up to 280 characters, one-level replies, likes, and follows
- Bookmarks, notifications (likes, replies, follows, mentions), and an unread badge
- Hashtags with trending tags, @mentions linking to profiles, rich text links
- Edit and pin your own posts; profile tabs for posts, replies, likes, and bookmarks
- Followers/following lists and people suggestions
- Search people, posts, and hashtags (`/search?q=...`), with recent searches
- Feed sorting (Latest/Top), infinite scroll, draft autosave, keyboard shortcuts
  (`n`, `/`, `?`), light/dark/system theme, and feed density setting

## Embeds & sharing

Share posts and profiles to Discord, Facebook, X, Telegram, WhatsApp,
LinkedIn, and email from the Share dialog, or embed them on any website
(iframe, script with auto-resize, and oEmbed discovery). Public share
pages live on the server at `/s/posts/:id` and `/s/users/:username`.
Details, examples, and the privacy model: `docs/embeds.md`.

## Languages

The whole product — web app, share/embed pages, feeds and the offline
page — is localized in Polish, English, German, Spanish, French and
Ukrainian, following the browser language by default with a selector in
Settings. Architecture, negotiation rules and the hardcoded-text audit:
`docs/i18n.md` (`node scripts/check-i18n.mjs`).

## Image uploads

Post images, avatars and profile banners upload straight from the browser
to any S3-compatible bucket (AWS S3, MinIO, Cloudflare R2, Supabase
Storage) via presigned PUT URLs — the server only signs, it never receives
file bytes. Uploads are optional: without S3 env config the app runs
normally and the upload procedure reports "not configured". Flow, env
variables, bucket CORS and provider examples: `docs/uploads.md`.

Design system: `docs/design-system.md`. Latest big change:
`docs/mega-update-2026-12-13.md` (includes the database migration notes —
apply it before deploying that code).

This project was created with [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack), a modern TypeScript stack that combines React, TanStack Router, Fastify, TRPC, and more.

## What's new (2026-12-14)

67 additions: quotes, reposts, polls, image/link cards, scheduling, drafts page,
edit history, views, likers, hide/report/mute/block, muted words, private
accounts with follow requests, sessions/password/export, Explore, hashtag
pages and following, trending people, top posts, search operators and
autocomplete, profile banner/links/status/birthday, bookmark collections and
notes, author stats, notification filters/grouping/sound, accessibility and
personalization preferences, PWA/offline, sitemap/robots/RSS/JSON Feed,
richer embeds, `/health` and `/status`. Full checklist with evidence:
[docs/67-things-2026-12-14.md](docs/67-things-2026-12-14.md). Database changes
are in migration `20261214010000_sixty_seven` and must be applied before deploy.

## Chat and extras (2026-12-14)

incommon Chat: 1:1 DMs with message requests, group chats with roles and
invite links, broadcast channels with subscriptions and a catalog, reactions,
replies, forwarding, edit/delete/pin, polls, voice notes and S3 attachments,
stickers, scheduled and disappearing messages, read receipts, typing
indicators, search, media gallery, folders/archive/pinned conversations,
mini chat window, WebRTC 1:1 audio/video calls with screen sharing and PiP,
and text Live Rooms with host/speaker/listener roles. Realtime over SSE
(`GET /events`) with polling fallback. Plus Stories, Notes, Events, Spaces,
Boards/Moments, Custom Feeds, Common Ground interest matching, Discover
People, Local feed, Music status, Collaborations, Bookmarks Pro, Creator
Studio and Wrapped. Architecture, TURN env and honest limits (no E2EE, no
SFU for group calls/live media yet): `docs/chat.md`; source spec:
`docs/chat-spec.md`. Database changes are in migration
`20261214210000_chat` and must be applied before deploy.

## Features

- **TypeScript** - For type safety and improved developer experience
- **TanStack Router** - File-based routing with full type safety
- **TailwindCSS** - Utility-first CSS for rapid UI development
- **Shared UI package** - shadcn/ui primitives live in `packages/ui`
- **Fastify** - Fast, low-overhead web framework
- **tRPC** - End-to-end type-safe APIs
- **Node.js** - Runtime environment
- **Prisma** - TypeScript-first ORM
- **PostgreSQL** - Database engine
- **Authentication** - Better-Auth
- **Turborepo** - Optimized monorepo build system

## Getting Started

First, install the dependencies:

```bash
pnpm install
```

## Database Setup

Generate the Prisma client before development, typechecking, or building, including in CI and deployment builds. Run this again after changing the Prisma schema:

```bash
pnpm run db:generate
```

This project uses PostgreSQL with Prisma.

1. Make sure you have a PostgreSQL database set up.
2. Update your `apps/server/.env` file with your PostgreSQL connection details.

3. Apply the schema to your database:

```bash
pnpm run db:push
```

Then, run the development server:

```bash
pnpm run dev
```

Open [http://localhost:3001](http://localhost:3001) in your browser to see the web application.
The API is running at [http://localhost:3000](http://localhost:3000).

## UI Customization

React web apps in this stack share shadcn/ui primitives through `packages/ui`.

- Change design tokens and global styles in `packages/ui/src/styles/globals.css`
- Update shared primitives in `packages/ui/src/components/*`
- Adjust shadcn aliases or style config in `packages/ui/components.json` and `apps/web/components.json`

### Add more shared components

Run this from the project root to add more primitives to the shared UI package:

```bash
npx shadcn@latest add accordion dialog popover sheet table -c packages/ui
```

Import shared components like this:

```tsx
import { Button } from "@blabber/ui/components/button";
```

### Add app-specific blocks

If you want to add app-specific blocks instead of shared primitives, run the shadcn CLI from `apps/web`.

## Environment Configuration

Each app owns its environment schema in `.env.schema`. Varlock generates `src/env.ts` during installation; run `pnpm run env:generate` after changing a schema. Commit schemas, and keep secrets in ignored env files or your deployment platform.

Import the generated `ENV` accessor in application code. Shared database and auth packages receive configuration or initialized clients from the application. See [Varlock's monorepo guide](https://varlock.dev/guides/monorepos/).

Bun's automatic env loading is disabled in `bunfig.toml`; the framework integration or server bootstrap loads Varlock. Node deployments must include Varlock and its dependencies alongside the app schema.

Run standalone Node/Bun tools that use Varlock from the owning app directory so they load that app's schema and env files. `env:generate` only generates TypeScript files; it does not initialize environment values in a subsequent command.

## Deployment

### Docker Compose

- Target: web + server
- Config: `docker-compose.yml` (app Dockerfiles live in `apps/*/Dockerfile`)
- Build images: pnpm run docker:build
- Start: pnpm run docker:up
- Logs: pnpm run docker:logs
- Stop: pnpm run docker:down

Environment variables are read from each app's `.env` file (baked into web builds for public variables) and overridden in `docker-compose.yml` for container networking.

For more details, see the guide on [Deploying with Docker Compose](https://www.better-t-stack.dev/docs/guides/docker).

## Project Structure

```
blabber/
├── apps/
│   ├── web/         # Frontend application (React + TanStack Router)
│   └── server/      # Backend API (Fastify, TRPC)
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   ├── api/         # API layer / business logic
│   ├── auth/        # Authentication configuration & logic
│   └── db/          # Database schema & queries
```

## Available Scripts

- `pnpm run dev`: Start all applications in development mode
- `pnpm run build`: Build all applications
- `pnpm run dev:web`: Start only the web application
- `pnpm run dev:server`: Start only the server
- `pnpm run check-types`: Check TypeScript types across all apps
- `pnpm run db:push`: Push schema changes to database
- `pnpm run db:generate`: Generate database client/types
- `pnpm run db:migrate`: Run database migrations
- `pnpm run db:studio`: Open database studio UI
- `pnpm run docker:build`: Build the Docker Compose images
- `pnpm run docker:up`: Build and start the Docker Compose stack
- `pnpm run docker:logs`: Tail logs from the Docker Compose stack
- `pnpm run docker:down`: Stop the Docker Compose stack

## Better Auth Schema Generation

After changing auth plugins or schema options, run `pnpm run auth:generate` from the project root. It writes a **reference only** schema to `docs/generated/auth-reference.prisma`. Never copy it over `packages/db/prisma/schema/auth.prisma`: that file is hand-maintained (profile fields and relations), and the `TwoFactor`/`Passkey` models already live in `account.prisma`/`beta1.prisma`, so overwriting creates duplicate models and breaks Prisma validation. Diff the reference against the schema files and merge changes manually, then migrate. If you already overwrote it, restore with `git checkout -- packages/db/prisma/schema/auth.prisma`, then run `pnpm db:generate`.
