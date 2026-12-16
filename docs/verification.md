# Verify a revision

Record the Git revision, versions, database target **without credentials**,
commands, failed checks and skips. Use only disposable test data. A green
build is not evidence that migrations, sign-in or delivery work.

## Static and unit checks

After [local setup](../apps/fumadocs/content/docs/quickstart.mdx), run
from the repository root:

```bash
pnpm db:generate
pnpm audit:migrations
node scripts/check-i18n.mjs
pnpm test:api
pnpm --filter server test
pnpm test:web
pnpm check-types
pnpm --filter fumadocs types:check
pnpm build
```

- `test:api` covers the API package, including feed ranking. The
  separate `server` suite exercises HTTP routes, including bot credentials.
- `fumadocs types:check` runs Next route type generation before TypeScript.
  For docs changes, [check the running docs](../apps/fumadocs/README.md)
  including search, Markdown and source links.
- `audit:migrations` checks static consistency. It cannot prove the SQL
  applies on a new database or an upgrade preserves existing data.
- `pnpm verify:all` combines several checks, but can skip Docker services,
  integration tests and Playwright. Check each outcome; **SKIP is not PASS**.

## Database and runtime

Provision a new disposable database and verify the host and database name
of both `DATABASE_URL` and `DATABASE_URL_UNPOOLED`. The latter takes
precedence in the CLI. Never run reset helpers against a valued database.

```bash
pnpm --filter @blabber/db exec prisma migrate deploy
pnpm --filter @blabber/db exec prisma migrate status
```

Repeat on a separate, sanitized copy of the previous schema. Check for
pending migrations and verify old records still load. The default runtime
uses `PrismaNeon`. A plain Docker SQL service alone is insufficient for
the application. The [CI workflow](../.github/workflows/ci.yml) uses a
[test-only loopback transport](../packages/db/test/local-postgres.mjs)
for the unbundled server. Do not use that transport in a deployment.

## Browser tests

Start the [API and web app](../apps/fumadocs/content/docs/quickstart.mdx).
Check [API health](http://localhost:3000/health) and open the
[web app](http://localhost:3001). The browser suite creates accounts and
writes data. Use a test mailbox and object storage, never real users.

```bash
pnpm exec playwright install chromium firefox webkit
pnpm exec playwright test -c e2e/playwright.config.ts
```

For one target append `--project=chromium`, `--project=firefox`,
`--project=webkit` or `--project=mobile`. The mobile project uses a Pixel 7
profile. Override `E2E_BASE_URL` only for an isolated test web origin.
Review skips for unsupported media features, traces and screenshots.
Treat artifacts as sensitive: they may contain sessions or user content.

## Manual release checks

| Area | Expected result |
| --- | --- |
| [Bot API](../apps/fumadocs/content/docs/bot-api.mdx) | Open Developer settings (`/developers`), create a read-only token and confirm it is also listed in Settings → Account. Confirm `GET /me` identifies the owner, writing fails with `403` and a fresh request after revocation fails with `401`. |
| Bot publishing | With a separate write token, send one intentional test post. Confirm it appears under the owner and that a read-only token cannot see restricted content. Revoke both credentials. |
| [Feed](../apps/fumadocs/content/docs/ranking.mdx) | Change Recommended to Latest, switch tabs and return. Block and mute a test author. Confirm ineligible posts and nested quotes stay inaccessible. Interrupt page two, retry and check earlier cards are not lost or duplicated. |
| Account | With closed registration enabled, reject missing and reused codes and redeem a fresh one. Verify password reset via a test mailbox. |
| Chat | Send across instances with Redis configured. Disconnect and reconnect. Verify receipt once and check scheduled jobs run once. |
| Media | Upload and view a test image. Exercise WebRTC and LiveKit from separate networks, including TURN fallback and listener permissions. |
| Accessibility | Test keyboard navigation, focus after dialogs close, narrow screens and assistive technology. Switch each supported language. |
| Operations | Verify `/health` service values, rehearse a scratch restore, inspect errors and verify the deployed revision. |

Use the [deployment runbook](deployment.md) and
[beta checklist](beta-readiness.md) for a go/no-go decision.
