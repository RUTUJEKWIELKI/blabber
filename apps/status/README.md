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

Set the web build variable `VITE_PUBLIC_STATUS_URL` to the verified standalone
HTTPS URL. When unset, the signed-in status page works without an external
link. No web deployment is needed for guests to use the standalone site.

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
