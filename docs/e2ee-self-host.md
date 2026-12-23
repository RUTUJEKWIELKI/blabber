# Run the experimental secure inbox locally

This is an isolated test homeserver for the web app's **separate** `/secure-messages` route. It is not an upgrade to existing Messages and does not migrate any history. A Matrix test account and its device keys are separate from an Incommon account. Do **not** enter your Incommon password in the Matrix sign-in form. The pilot neither implements Signal nor connects to the Signal network.

## Five-minute operator setup

Use Linux, macOS or WSL2 with Python 3, Docker Engine 28+ and Docker Compose v2.20+. Run as an ordinary user able to use Docker. This stack has its own Compose project, SQLite database and signing keys. It does not read the app's `.env`, connect to Neon, or start with the regular Incommon stack.

1. From the repository root, run `cd deploy/e2ee && ./pilot.sh start`. This checks the engine and Compose manifest, creates a private `.state/` directory, starts Synapse and Caddy and checks the published API. It publishes only `127.0.0.1:18008`, **not** Synapse's native port. Do not forward this port on your router or tunnel it publicly.
2. Run `./pilot.sh account alice`, then `./pilot.sh account bob`. The upstream registration tool prompts privately for each password and creates non-admin accounts inside the container. Choose separate test passwords. Their complete Matrix IDs are `@alice:pilot.invalid` and `@bob:pilot.invalid`. The shared registration secret never enters the browser or a command argument.
3. In a separate terminal, launch the normal **local** Incommon web development environment on **`http://localhost:3001`** with the following frontend build variables, in addition to its regular local settings:

   ```dotenv
   VITE_E2EE_EXPERIMENTAL=true
   VITE_E2EE_MATRIX_HOMESERVER=http://127.0.0.1:18008
   ```

   Restart Vite after setting these values. Do not set these variables on the ordinary public website. Use a fresh browser profile with no service worker from previous Incommon builds. The pilot rejects a controlled page; do not override the guard. Use two distinct profiles with persistent browser storage, not merely two tabs.
4. Sign in to your local Incommon test account if prompted, then open `http://localhost:3001/secure-messages` and sign in with that profile's **Matrix** test account. Follow the device/trust prompts; compare the displayed verification values through an independent channel. Try the encrypted-room flow between Alice and Bob using their full Matrix IDs. For acceptance, verify that a missing trust step prevents sending, and that the ordinary Messages inbox **does not** show the secure message. Room ciphertext does not hide account IDs, device IDs, room membership, event timing or sizes from the homeserver.
5. Run `./pilot.sh check` at any time for read-only gateway checks. To stop: `./pilot.sh stop`. Restarting keeps `deploy/e2ee/.state/` and existing accounts. Browser device storage is separate: an empty/new profile is **not** recovery for lost keys. Do not delete the state directory, browser data or backup material as a routine repair.

### What gets exposed?

| Surface | Local behavior |
| --- | --- |
| Browser gateway | Only the Matrix Client-Server prefix; exact CORS origin `http://localhost:3001` and no forwarded cookies. Other browser origins fail before reaching Synapse. CORS is **not** an authorization method: native clients on the host still require their own credentials. |
| Registration / administration | No public registration, including guests. The shared-secret admin registration endpoint is accessible only inside the private service, never through the gateway. |
| Federation | No federation listeners, no trusted external key servers, empty federation domain allowlist, no edge routes for keys or federation. Synapse is attached only to an internal Docker network. |
| Local state | Operator-owned files in `.state/`, with fresh secrets. No access logs or debug traces; readiness is available without using credentials. The app server receives no Matrix session tokens through this gateway. |
| Scope | The pilot verifies its own encrypted room flow. It does not turn every possible Matrix client into an E2EE-only client. Legacy Incommon messages, bots and attachments are not encrypted by this setup. |

If startup fails, run `./pilot.sh check` and `PILOT_UID="$(id -u)" PILOT_GID="$(id -g)" docker compose -f compose.yaml ps` in `deploy/e2ee`. Keep the default ports and origins for this recipe: `localhost:3001` and `127.0.0.1:3001` are different browser origins. Do not fix CORS by accepting `*` or by disabling browser security. Memory pressure, slow image pulls or a conflicting port can prevent startup; address these and rerun `start`. Do not share the state directory, account passwords, device keys or tokens.

## Before even a private HTTPS staging trial

The sample configuration intentionally will **not** serve production. Do not publish the SQLite pilot, its accounts or its images' internal ports. Start a distinct staging deployment only after reviewing the threat model:

- Choose a permanent Matrix server name and HTTPS API hostname **before** creating accounts; the domain part of Matrix IDs cannot be renamed. Set the real `public_baseurl`. Use a separate PostgreSQL database with protected credentials and a tested restore, never the existing chat schema. Server backup is not client key recovery.
- Serve a dedicated Incommon web origin over HTTPS, with no inherited service worker, analytics, browser session replay or third-party scripts. Serve the Matrix API through a separate trusted TLS reverse proxy. Pin the exact Matrix origin in the browser CSP and the exact Incommon web origin in the gateway CORS policy; render security headers for successes, errors and preflight. Use the same reviewed proxy route restrictions and avoid body/header/query logging at every layer.
- Keep registration and federation closed. Do not expose `/_synapse/admin`, `/_matrix/federation`, `/_matrix/key`, port 8008 or 8448 to the internet. Firewall backend egress, restrict local admin access, use independent credentials, review rate limits and admission procedures; CORS alone does not achieve client isolation.
- Recheck upstream patches, image manifest digests, configuration and security advisories. Verify actual TLS, client origin, ciphertext-only delivery, device changes, trust revocation and failure handling on the **built** app with at least two real browser devices. Do not transfer accounts, enable a production flag or represent existing messages as encrypted until identity binding, device/recovery UX and an independent security review are complete.

References: [Synapse installation and server naming](https://element-hq.github.io/synapse/latest/setup/installation.html), [Synapse configuration](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html), [Synapse release v1.167.1](https://github.com/element-hq/synapse/releases/tag/v1.167.1), [Caddy v2.11.9](https://github.com/caddyserver/caddy/releases/tag/v2.11.9).
