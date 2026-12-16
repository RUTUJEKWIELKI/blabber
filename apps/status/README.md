# Standalone service status

This is a second, public entry point, not a redirect to the signed-in web app.
It serves the static files in `public/` and only needs the public `GET /health`
response from incommon. Each service has a shareable fragment, for example
`/#database`. The app's own `/status` route stays in the web project.

## Deploy on Vercel

1. Import the same Git repository as a **new project** (e.g. `incommon-status`).
   Select the branch containing these files. Do not change the root of the
   existing web/API project.
2. Select **Root Directory: `apps/status`** and **Framework Preset: Other**.
   The local `vercel.json` skips installation and compilation and publishes
   only `public/`. No database, environment secrets or extra integrations are
   required. Keep the project's public production URL available to guests.
3. For a fork, first replace the rewrite destination with your own canonical
   HTTPS health URL. Never target this status site itself. Only the exact
   `/health` path should be proxied, not the entire API. The page requests
   it without credentials. Keep this endpoint public and free of private data.
4. Verify the generated project URL before optionally attaching
   `status.incommon.rocks` to the new project. Use the DNS record Vercel
   gives you for that subdomain only. Do not move the apex or `www` records.
   Confirm HTTPS and test in a signed-out browser before sharing the URL.

## Other hosts

Publish `apps/status/public/` as the document root. Configure an exact,
same-origin reverse proxy for `/health` to the public API origin. Preserve
HTTP status, JSON content type and body, disable caching, and do not forward
cookies or authorization headers. Do not route failures to `index.html`.
A plain static file server with no such proxy only serves the shell.

## In-app link

Set `VITE_PUBLIC_STATUS_URL` in the web build to the standalone HTTPS URL.
When unset, the signed-in status page works without an external link. Guests
can use the standalone site without a new web deployment.

## Verify the deployment

- Open `/`, follow a service link, reload, and confirm the same service is
  selected. The page and its assets must load without signing in to incommon.
- Inspect `/health`: expect fresh JSON with an ISO timestamp and
  `services.database`, `redis`, `storage` and `jobs`. HTTP 200 can still mean
  degraded service. A database outage can return valid JSON with HTTP 503.
  An optional service marked `not_configured` is not an outage.
- In browser developer tools, block the status site's `/health` request and
  reload. The static shell must still load without reporting a healthy system.
  Unblock the request and retry to verify recovery.

The page is independently deployable, not an independent monitoring network.
It relies on the main API for observations. A shared hosting or DNS outage can
affect both projects. The API's `uptime` field is **process age in seconds**,
not an availability percentage. Do not infer incident-free days from missing
samples.

## Background history

The separate status project also proxies `/history.json` to the public
`status-history` data branch of the official repository. This single file is
a JSON snapshot of up to 90 UTC dates. Content-type and caching can differ
from `/health`: GitHub's raw response may be plain text and may take a few
minutes to refresh. Missing history should not prevent the page from showing
live measurements. Before the first sample, the upstream may return 404.

On the official repo's default branch, GitHub Actions attempts an anonymous
probe every ten minutes. Maintainers can run **Record public status history**
manually from Actions, on that same branch. It uses only the built-in,
short-lived `GITHUB_TOKEN` with `contents: write` in the sampling job; no
credential, SQL database, Vercel function or paid integration is required.
Keep writes to the dedicated history branch permitted; the collector refuses
to overwrite a branch that does not contain its ownership marker. Do not
configure any deployment to publish the `status-history` branch. The
collector publishes via a normal fast-forward update and writes only the
data branch. It does not merge or deploy the default branch.

The scheduler may start late, skip runs, or disable scheduled workflows
after extended repository inactivity. At most one observation is recorded per
ten-minute UTC slot. Only slots actually sampled count, even if a probe fails.
A transport failure or unreadable health data does not mark dependencies
as down; an explicit HTTP 5xx records an endpoint error, and valid database
failure responses are recorded separately. Optional, unconfigured dependencies
are not treated as outages. Latency is the response time observed by this one
collector, not regional response time or request latency for users. Any
displayed availability percentage describes the observed healthy/failing
samples only, **not all elapsed time**. No rates are inferred for missing
samples, and no credentials, queue depths or raw response payloads are stored.
