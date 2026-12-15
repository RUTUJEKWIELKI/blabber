# Private page snapshots

Compose starts the reader with no network, no application credentials and a shared Unix socket. The API needs READER_SOCKET=/run/reader/render.sock and the same UID (1000) as the worker. Standalone API runs without this setting serve text only. Keep READER_TRUSTED_HOSTS unset outside managed test environments with independently enforced egress restrictions.

The host needs user namespaces for sandboxed Chromium and cgroup limits. The seccomp profile comes from [Playwright v1.55.0](https://github.com/microsoft/playwright/blob/v1.55.0/utils/docker/seccomp_profile.json) (Apache-2.0). Never disable the sandbox if the smoke test fails. Rebuild regularly to update Chromium.

    docker compose --profile app up -d --build reader
    docker compose --profile app exec -T reader node --input-type=module < deploy/reader/smoke.mjs

Only static same-origin script and stylesheet references are downloaded, up to 16 files, 1 MB each and 4 MB combined. The browser has no outbound network. Remote images, external fonts, API calls and dynamically fetched modules may be missing. Each snapshot uses a fresh browser. Clients receive a JPEG of the first viewport and extracted text. Treat page content as untrusted. URLs including query parameters are visible to the API and destination. Avoid links containing credentials or personal tokens.
