# incommon Docs

The documentation site is a separate Next.js app. It needs no database,
account, API server or application secrets.

From the **repository root** with Node 24 and the pinned pnpm version:

```bash
pnpm --filter fumadocs install --frozen-lockfile --ignore-scripts
pnpm --filter fumadocs dev
```

Open [localhost:4000/docs](http://localhost:4000/docs). The root redirects
to the docs index. A filtered install is for docs only; run a full
`pnpm install --frozen-lockfile` before developing the rest of the monorepo.

## Edit and verify

- Add a page to [content/docs](content/docs) with a unique `title` and
  `description` in the front matter. Include the slug in
  [meta.json](content/docs/meta.json) (or the section’s own `meta.json`). Use relative `.mdx` links between
  guides so GitHub and the site's link resolver both find the source.
- [src/lib/source.ts](src/lib/source.ts) drives the sidebar, search and
  Markdown exports. [src/lib/shared.ts](src/lib/shared.ts) sets branding
  and the repository for the source link.
- Run `pnpm --filter fumadocs types:check` and `pnpm --filter fumadocs build`.
  To inspect the build, stop the dev server and run
  `pnpm --filter fumadocs exec next start --port 4000`.
- Run `node --test apps/fumadocs/scripts/first-bot.test.mjs` to exercise
  the starter script against mocked responses. No API credentials are needed.
- Run `node apps/fumadocs/scripts/check-docs.mjs` against the local server.
  Follow the index links, search for “token”, open a result and check
  `/docs/bot-api.md`, `/llms.txt` and `/llms-full.txt`. Verify the source
  link resolves under `apps/fumadocs/content/docs` after merge.
- After changing the app’s tRPC router registration, regenerate the
  [procedure index](content/docs/api/procedures.mdx) from a full monorepo
  install with `node apps/fumadocs/scripts/check-api-reference.mjs --write`.
  Run the same command without `--write` to check for drift.
- Keep examples safe to copy. Never paste live origins with credentials,
  cookies, tokens, private messages or production logs into MDX. Every
  page is publicly searchable and exported in plain text.

## Hosting

On Vercel, open `/docs` on the **application domain**. The public root
`/` belongs to the web app. The [service rewrites](../../vercel.json)
send docs pages and exports, `/_next/*`, `/api/search`, `/og/docs/*`
and `/openapi/bot-v1.json` to Next.js. Keep these before Fastify's
`/api/*` and `/og/*` rules and the web fallback. The first match wins.

Social previews use `DOCS_ORIGIN` if set before building. Supply an
HTTP(S) origin such as `https://docs.example.com`, **without** `/docs`,
credentials, a query or a fragment. Otherwise the build uses Vercel's
`VERCEL_PROJECT_PRODUCTION_URL`, then `VERCEL_URL` (both hostnames use
HTTPS), then `http://localhost:4000`. Run
`node --test apps/fumadocs/scripts/docs-origin.test.mjs` to check this order.

For standalone hosting, run the Next.js app at the root of a separate
origin. Only this standalone root redirects to `/docs`. The Compose
stack does not start the docs service.
