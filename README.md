<p align="center">
  <img src="docs/assets/banner.svg" alt="incommon" width="100%">
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square">
  <img alt="React" src="https://img.shields.io/badge/React-TanStack%20Router-149BF3?style=flat-square">
  <img alt="Fastify" src="https://img.shields.io/badge/Fastify-tRPC-101828?style=flat-square">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-Prisma-336791?style=flat-square">
  <img alt="Status" src="https://img.shields.io/badge/status-beta-F79009?style=flat-square">
</p>

incommon is a self-hosted social platform: short posts and a feed, direct
messages and group chat, broadcast channels, stories, live rooms, and an
admin panel, in one TypeScript monorepo you run on your own infrastructure.

## Status

Beta. The feature set is broad and covered by unit and API tests, but the
project has not had a public release yet. A few things to know before you
deploy it for real users:

- **No end-to-end encryption.** Direct messages are stored on the server.
  The plan is documented in [docs/e2ee-plan.md](docs/e2ee-plan.md); nothing
  in the UI claims otherwise.
- **Some features need external configuration** and stay off until you
  provide it: S3 uploads, Redis, LiveKit/TURN for group calls, SMTP for
  account email, OAuth providers, Web Push, GIF search, post translation.
  Without them the app still runs and reports those features as not
  configured.
- **End-to-end verification is incomplete.** Playwright scenarios exist in
  `e2e/`, but they need Docker services to run; see
  [docs/verification.md](docs/verification.md) and the honest status table in
  [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md).

## Features

**Posts and feed**

- Short posts with replies, quotes, reposts, polls, scheduling, drafts,
  edit history, pinning, and view counts
- Rich text: bold, italic, underline, strikethrough, spoilers, code,
  blockquotes, lists, links, hashtags, and mentions, rendered by one
  shared parser everywhere
- For you / Following feeds, Explore, hashtag pages, custom feeds,
  bookmarks with collections, search with operators
- Image uploads straight from the browser to any S3-compatible bucket
  via presigned URLs; the server only signs, it never receives file bytes
- Public share pages and embeds (iframe, script with auto-resize, oEmbed)
  with a strict public-data model: [docs/embeds.md](docs/embeds.md)

**Chat**

- 1:1 direct messages with message requests, reactions, replies,
  forwarding, edit/delete/pin, voice notes, attachments, stickers,
  scheduled and disappearing messages, read receipts, and typing indicators
- Group chats with roles and invite links; broadcast channels with
  subscriptions and a public catalog
- Realtime over Server-Sent Events with polling fallback; optional Redis
  pub/sub for multi-instance setups
- 1:1 WebRTC audio/video calls with screen sharing; group calls and live
  rooms through LiveKit when configured

**Social**

- Stories with an editor, polls, questions, highlights, and archive
- Notes, events with RSVP, spaces, boards, Common Ground interest
  matching, daily question, projects, time capsule, Ask Me, quiet mode
- Friends and close friends, lists, guestbook, profile themes, badges,
  domain verification, and a "view as someone else" preview that respects
  your privacy settings

**Account, privacy, safety**

- Email/password, OAuth (Google, GitHub, Apple), passkeys, two-factor
  authentication, active sessions, login alerts
- Private accounts with follow requests, mute, block, muted words,
  reporting, a privacy center with per-field visibility, data export,
  account deactivation and deletion with a grace period
- Beta invite codes and a waitlist for controlled launches

**Admin**

- Dashboard with DAU/WAU/MAU and retention, user and content moderation,
  reports and appeals, roles and permissions, audit log, feature flags,
  maintenance mode, announcements, and service monitoring at `/admin`

**Languages**

The whole product, including share/embed pages and the offline page, is
localized in Polish, English, German, Spanish, French, and Ukrainian.
Zero hardcoded UI strings is enforced by an audit script; see
[docs/i18n.md](docs/i18n.md).

## Tech stack

| Layer | Technology |
| --- | --- |
| Web | React, TanStack Router, Tailwind CSS, shared UI package |
| Server | Fastify, tRPC, Better-Auth, Server-Sent Events |
| Database | PostgreSQL with Prisma and versioned migrations |
| Optional services | Redis, S3-compatible storage, LiveKit, coturn |
| Tooling | Turborepo, pnpm workspaces, Vitest, Playwright |
| Docs app | Fumadocs (`apps/fumadocs`) |

## Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="incommon architecture" width="100%">
</p>

```
apps/
  web/        React frontend (TanStack Router)
  server/     Fastify API, auth, realtime, embeds, background jobs
  fumadocs/   Documentation site
packages/
  api/        tRPC routers and business logic
  auth/       Better-Auth configuration
  db/         Prisma schema and migrations
  ui/         Shared components and design tokens
  config/     Shared tooling configuration
```

PostgreSQL is the only hard requirement. Redis, S3, LiveKit, and TURN are
optional and enable realtime scaling, uploads, and group calls.

## Getting started

Requirements: Node.js 22 or 24 LTS, pnpm 12, Docker, Git.

```bash
git clone https://github.com/RUTUJEKWIELKI/blabber.git incommon
cd incommon
corepack enable && corepack prepare pnpm@12.26.0 --activate
pnpm install
pnpm setup:local   # checks + creates .env from the example (never overwrites)
pnpm dev:full      # Docker infra + migrations + web and server
```

Then open [http://localhost:3001](http://localhost:3001) and register an
account. The API runs at [http://localhost:3000](http://localhost:3000).

`pnpm dev:full` starts PostgreSQL, Redis, MinIO, LiveKit, and coturn via
Docker Compose, waits for the database, generates the Prisma client,
applies migrations, and starts the apps. Without Docker, point
`DATABASE_URL` in `.env` at an existing PostgreSQL instance and run the
same command; uploads and calls stay unavailable until you add those
services.

The full walkthrough, including Windows notes and troubleshooting, is in
[docs/START-HERE.md](docs/START-HERE.md).

### First admin

Set your email in `.env`, restart the server, and sign in with that account:

```env
ADMIN_EMAILS=you@example.com
```

The admin panel appears at `/admin`. From there you can grant `admin` or
`moderator` roles to other accounts (stored in the `role` column of the
`user` table) and remove the env entry afterwards.

## Configuration

Configuration lives in `.env` (see `.env.example`). Each app also owns an
env schema (`.env.schema`); Varlock generates typed accessors during
install. The keys that matter most:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `BETTER_AUTH_SECRET` | Auth signing secret (required, generate your own) |
| `BETTER_AUTH_URL` | Public URL of the server |
| `CORS_ORIGIN` | Public URL of the web app |
| `ADMIN_EMAILS` | Bootstrap admin accounts, comma-separated |
| `REDIS_URL` | Optional realtime pub/sub and rate limits |
| `S3_*` / `AWS_*` | Optional uploads to an S3-compatible bucket |
| `LIVEKIT_*` / `TURN_*` | Optional group calls and live rooms |
| `SMTP_*` | Optional account email (verification, reset, invites) |

Values in `.env.example` are public development defaults. Never keep them
on an internet-facing server; `pnpm env:check` refuses known dev secrets.

## Development

```bash
pnpm dev                 # all apps in development mode
pnpm build               # production build
pnpm check-types         # TypeScript across the monorepo
pnpm test:web            # web unit tests (Vitest)
pnpm test:api            # API tests
node scripts/check-i18n.mjs   # hardcoded-string and translation audit
pnpm db:generate         # regenerate the Prisma client after schema changes
pnpm verify:all          # full local verification (needs Docker)
pnpm beta:check          # beta readiness checklist
```

Database changes go through Prisma migrations in
`packages/db/prisma/migrations/`. Do not edit applied migrations, and do
not use `pnpm db:push` on a database you care about.

One warning that has bitten before: `pnpm auth:generate` writes a
reference-only schema to `docs/generated/auth-reference.prisma`. Never copy
it over `packages/db/prisma/schema/auth.prisma`, which is hand-maintained;
merge differences manually instead.

## Deployment

A production Compose stack with Caddy for automatic HTTPS, plus setup,
backup, restore, and rollback scripts, is documented in
[docs/deployment.md](docs/deployment.md) and
[docs/production.md](docs/production.md). Read the beta readiness
checklist in [docs/beta-readiness.md](docs/beta-readiness.md) before
inviting real users.

## Documentation

- [Getting started](docs/START-HERE.md) — local setup, first admin, troubleshooting
- [Implementation status](docs/IMPLEMENTATION_STATUS.md) — honest per-feature status
- [Chat](docs/chat.md) — messaging, calls, LiveKit/TURN configuration
- [Embeds](docs/embeds.md) — share pages, widgets, privacy model
- [Uploads](docs/uploads.md) — S3 configuration and bucket CORS
- [Internationalization](docs/i18n.md) — languages and the hardcoded-text audit
- [Rich text](docs/rich-text.md) — supported formatting syntax
- [Design system](docs/design-system.md) — tokens and components
- [Admin panel](docs/admin.md) — roles, permissions, moderation
- [Deployment](docs/deployment.md) — production Compose and HTTPS
- [E2EE plan](docs/e2ee-plan.md) — why messages are not end-to-end encrypted yet

## Contributing

Issues and pull requests are welcome. Please use the issue templates, read
[CONTRIBUTING.md](CONTRIBUTING.md), and keep new UI text translated in all
six languages.

## Security

Please do not open public issues for vulnerabilities. See
[SECURITY.md](SECURITY.md) for how to report them privately.

## License

Open source under the [GNU Affero General Public License v3.0](LICENSE)
(AGPL-3.0-only). You may use, modify, and share the code, including
commercially, but if you run a modified version as a network service, you
must offer its complete corresponding source code to the users of that
service under the same license.

## Acknowledgements

Scaffolded with [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack)
(React, TanStack Router, Fastify, tRPC). Built on Better-Auth, Prisma,
Tailwind CSS, and Turborepo.
