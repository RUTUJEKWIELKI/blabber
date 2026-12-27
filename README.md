<p align="center">
  <img src="docs/assets/banner.svg" alt="incommon" width="100%">
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-monorepo-3178C6?style=flat-square">
  <img alt="React" src="https://img.shields.io/badge/React-TanStack%20Router-149BF3?style=flat-square">
  <img alt="Fastify" src="https://img.shields.io/badge/Fastify-tRPC-101828?style=flat-square">
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-Prisma-336791?style=flat-square">
  <img alt="Status" src="https://img.shields.io/badge/status-beta-F79009?style=flat-square">
</p>

incommon is a self-hosted social platform: short posts and a feed, direct
messages and group chat, broadcast channels, stories, live rooms, and an
admin panel, in one TypeScript monorepo you run on your own infrastructure.

[Hosted docs](https://www.incommon.rocks/docs) ·
[Using incommon](https://www.incommon.rocks/docs/using-incommon) ·
[Run locally](https://www.incommon.rocks/docs/quickstart) ·
[Self-host on Linux, macOS or Windows](https://www.incommon.rocks/docs/self-hosting) ·
[Sign in with Incommon](https://www.incommon.rocks/docs/sign-in-with-incommon) ·
[Build your first bot](https://www.incommon.rocks/docs/first-bot) ·
[Bot API v1](https://www.incommon.rocks/docs/bot-api) ·
[Feed ranking](https://www.incommon.rocks/docs/ranking) ·
[Architecture](https://www.incommon.rocks/docs/architecture) ·
[Tests and deployment](https://www.incommon.rocks/docs/operations)

## Status

**Beta.** Verify the revision you intend to run. Historical QA reports
describe earlier snapshots, not the current deployment.

- **Encryption depends on the conversation, not just the account setting.**
  Unconverted messages and earlier plaintext history remain server-readable.
  An enrolled [ordinary private DM](docs/native-mls-production-dm-lifecycle.md)
  becomes encrypted-only after its participants verify their devices and complete
  activation. [Private groups and files](docs/native-mls-production-groups-media.md)
  have separate rollout gates and consent; an enabled DM pilot does not enable them.
  The [experimental Matrix inbox](docs/e2ee-self-host.md) is a separate system.
- **Use a compatible database.** The application uses `PrismaNeon`,
  while migration tools use PostgreSQL directly. Successful migrations
  against a plain Docker database do not prove the app can query it.
- **Test integrations separately.** Storage, SMTP, Redis, LiveKit, TURN,
  OAuth and Web Push require configuration. Check actual flows, not
  just a green build or an HTTP 200 from `/health`.

## Features

**Posts and feed**

- Short posts with replies, quotes, reposts, polls, scheduling, drafts,
  edit history, pinning, and view counts
- Rich text: bold, italic, underline, strikethrough, spoilers, code,
  blockquotes, lists, links, hashtags, and mentions, rendered by one
  shared parser everywhere
- For you with page-local recommendations, chronological Following by
  default, weekly discovery, trending hashtags, custom feeds,
  bookmarks with collections, search with operators
- Image uploads straight from the browser to any S3-compatible bucket
  via presigned URLs; the server only signs, it never receives file bytes
- Public share pages and embeds (iframe, script with auto-resize, oEmbed)
  with a strict public-data model: [docs/embeds.md](docs/embeds.md)

**Automation**

- [Bot API v1](https://www.incommon.rocks/docs/bot-api) under `/api/bots/v1`:
  open **Developer settings** (`/developers`) to create a scoped token,
  test the connection and revoke access. A bot can read up to 20
  eligible posts or publish text as the owner. No DM access.
  A write token publishes publicly. Use a separate read-only token for
  integrations that only need to read.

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

The web app has Polish, English, German, Spanish, French and Ukrainian
translations. The developer guides are in English. For the translation
audit see [docs/i18n.md](docs/i18n.md).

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

[Trace a request](https://www.incommon.rocks/docs/architecture) through
the app, server, Prisma and optional services.

## Getting started

Use Node.js 24 and pnpm 12.26.0. With Corepack installed, run
`corepack enable` first.

```bash
git clone https://github.com/RUTUJEKWIELKI/blabber.git incommon
cd incommon
pnpm install --frozen-lockfile
pnpm setup:local
```

**App:** [configure the two app env files](https://www.incommon.rocks/docs/quickstart)
before running migrations. `setup:local` only creates the root `.env`.
Use an isolated Neon-compatible development database. The quickstart
includes the exact API and web start commands, then checks
[API health](http://localhost:3000/health) and
[registration](http://localhost:3001).
See [START-HERE](docs/START-HERE.md) for Windows, optional Docker
services, invitation codes and troubleshooting.

**Docs:** `pnpm --filter fumadocs dev` serves
[localhost:4000/docs](http://localhost:4000/docs). No app credentials
or database needed. For a docs-only install, checks and separate hosting,
see [apps/fumadocs](apps/fumadocs/README.md).

### First admin

Set `ADMIN_EMAILS` in the API environment to an address you control and have verified,
restart and sign in at `/admin`. This grants an effective role without
changing the database. Verify another stored administrator before
removing the bootstrap address. See [admin roles](docs/admin.md).

## Configuration

See [the development example](.env.example), the
[API schema](apps/server/.env.schema) and the [web schema](apps/web/.env.schema).
Varlock generates typed accessors during install. Never expose a secret
via `VITE_*`. The keys that matter most:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `DATABASE_URL_UNPOOLED` | Direct CLI connection if using a pooler (same database) |
| `POLAR_ACCESS_TOKEN` | Optional server-only secret; leave unset when billing is not configured |
| `POLAR_SUCCESS_URL` | Required public redirect URL |
| `VITE_SERVER_URL` | Browser-facing API origin for split deployments |
| `BETTER_AUTH_SECRET` | Auth signing secret (required, generate your own) |
| `BETTER_AUTH_URL` | Public URL of the server |
| `CORS_ORIGIN` | Public URL of the web app |
| `ADMIN_EMAILS` | Bootstrap admins with verified addresses, comma-separated |
| `REDIS_URL` | Optional realtime pub/sub and rate limits |
| `S3_*` / `AWS_*` | Optional uploads to an S3-compatible bucket |
| `LIVEKIT_*` / `TURN_*` | Optional group calls and live rooms |
| `SMTP_*` | Optional account email (verification, reset, invites) |

Values in `.env.example` are public development defaults. Never keep them
on an internet-facing server. `pnpm env:check` checks `.env.production`
for common mistakes; it does not test the services.

## Development

```bash
pnpm build               # production build
pnpm check-types         # TypeScript across the monorepo
pnpm test:web            # web unit tests (Vitest)
pnpm test:api            # tRPC and business logic
pnpm --filter server test            # Fastify routes, including bots
pnpm --filter fumadocs types:check   # Next route types and TypeScript
node scripts/check-i18n.mjs   # hardcoded-string and translation audit
pnpm db:generate         # regenerate the Prisma client after schema changes
pnpm verify:all          # includes Docker checks when available; review SKIPs
pnpm beta:check          # beta readiness checklist
```

The [verification checklist](docs/verification.md) separates static checks,
unit tests and running-app checks. Database changes go through Prisma migrations in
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

- [Platform comparison](https://www.incommon.rocks/compare) — dated, linked feature evidence and limitations
- [Terms (review draft)](https://www.incommon.rocks/terms) · [Privacy (review draft)](https://www.incommon.rocks/privacy) · [Community guidelines (review draft)](https://www.incommon.rocks/community-guidelines) · [Cookie settings](https://www.incommon.rocks/cookies)
- [Changelog](https://www.incommon.rocks/changelog) · [JSON feed](https://www.incommon.rocks/changelog.json) · [source file](apps/web/public/changelog.json)
- [Hosted documentation](https://www.incommon.rocks/docs) — user guide, self-hosting, API and operator guides
- [Using incommon](https://www.incommon.rocks/docs/using-incommon) — Home, profiles, posting, messages and settings
- [Encrypted private messages](https://www.incommon.rocks/docs/encrypted-messaging) — manage your account key in Settings, enroll a browser and understand key loss
- [API reference](https://www.incommon.rocks/docs/api) — read the API overview and follow links to procedure and endpoint references
- [Getting started](https://www.incommon.rocks/docs/quickstart) — local setup and first sign-in

The hosted guides may be ahead of or behind the revision you run. For
that revision's instructions, see the [Fumadocs source](apps/fumadocs/content/docs)
and the repository runbooks below.

- [Local setup notes](docs/START-HERE.md) — first admin, conditional Docker setup and troubleshooting
- [Implementation status](docs/IMPLEMENTATION_STATUS.md) — historical per-feature notes
- [Chat](docs/chat.md) — messaging, calls, LiveKit/TURN configuration
- [Embeds](docs/embeds.md) — share pages, widgets, privacy model
- [Uploads](docs/uploads.md) — S3 configuration and bucket CORS
- [Internationalization](docs/i18n.md) — languages and the hardcoded-text audit
- [Rich text](docs/rich-text.md) — supported formatting syntax
- [Design system](docs/design-system.md) — tokens and components
- [Admin panel](docs/admin.md) — roles, permissions, moderation
- [Deployment](docs/deployment.md) — production Compose and HTTPS
- [E2EE plan](docs/e2ee-plan.md) — threat model and historical rollout stages
- [Portable account key](docs/native-mls-account-key.md) — settings entry, new devices, first-contact trust and key-loss limitations
- [Private group and attachment encryption](docs/native-mls-production-groups-media.md) — supported scope, consent, limits and operator configuration
- [Experimental secure inbox](docs/e2ee-self-host.md) — isolated account-bound private text, group, file and recovery pilot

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
