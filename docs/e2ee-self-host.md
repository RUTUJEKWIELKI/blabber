# Run the experimental secure inbox locally

This is an isolated test homeserver for the web app's **separate** `/secure-messages` route. It is not an upgrade to existing Messages and does not migrate any history. The default recipe uses a separate Matrix test account. The [optional account-bound mode](#optional-bind-the-pilot-to-real-local-incommon-test-accounts) provisions a passwordless identity from a recent Incommon sign-in. In both modes device keys stay on the client. Never enter an Incommon password in the Matrix sign-in form. The pilot neither implements Signal nor connects to the Signal network.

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
- Recheck upstream patches, image manifest digests, configuration and security advisories. Verify actual TLS, client origin, ciphertext-only delivery, device changes, trust revocation and failure handling on the **built** app with at least two real browser devices. Do not transfer accounts, enable a production flag or represent existing messages as encrypted until the deployed account binding, device and recovery journeys have been verified and independently reviewed.

References: [Synapse installation and server naming](https://element-hq.github.io/synapse/latest/setup/installation.html), [Synapse configuration](https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html), [Synapse release v1.167.1](https://github.com/element-hq/synapse/releases/tag/v1.167.1), [Caddy v2.11.9](https://github.com/caddyserver/caddy/releases/tag/v2.11.9).

## Optional: bind the pilot to real local Incommon test accounts

**This is an alternative to the manual Alice/Bob Matrix login above.** It does not import those Matrix accounts or migrate normal chat. Use a disposable separate staging deployment and test accounts, not production user data. In this mode a recently authenticated Incommon account can provision a passwordless Matrix identity in a reserved namespace.

1. Apply the repository's additive `20261223180000_secure_inbox_binding` migration to the **local Incommon test database**, after earlier migrations and before enabling the backend flag. It adds identity generations and hashed device bindings, not chat messages, private keys or durable Matrix access tokens.
2. Run `./pilot.sh bound-start` from `deploy/e2ee`. The overlay loads a separately generated Matrix Application Service registration with an **exclusive** `@ic_<32 hex>:pilot.invalid` namespace, a ten-minute maximum nonrefreshable access-token lifetime, and no outbound AS event delivery. Its server-to-server gateway on `127.0.0.1:18009` handles only the broker's three POST operations; never expose or forward this port. The normal browser gateway remains on `127.0.0.1:18008`. The credentials in `.state/bound/` are secret.
3. Set these **server-only** environment variables for the local Incommon API (replace the token file path with the actual absolute path). Never use a frontend-exposed variable, browser storage, debug endpoint or public artifact for the Application Service token.

   ```dotenv
   E2EE_MATRIX_BOUND_ENABLED=true
   E2EE_MATRIX_SERVER_NAME=pilot.invalid
   E2EE_MATRIX_PUBLIC_ORIGIN=http://127.0.0.1:18008
   E2EE_MATRIX_INTERNAL_ORIGIN=http://127.0.0.1:18009
   E2EE_MATRIX_AS_TOKEN_FILE=/absolute/path/to/blabber/deploy/e2ee/.state/bound/as-token
   E2EE_MATRIX_WEB_ORIGIN=http://localhost:3001
   ```

   The public Matrix origin must exactly equal the frontend's configured Matrix origin (no trailing slash, path or credentials). Enrollment and reset reject mismatches before issuing a session. The exact web origin must also be allowed by the API's existing CORS configuration. `E2EE_MATRIX_AS_TOKEN` is an alternative for a server secret manager without file mounts (use one source only). Production builds require HTTPS for the private upstream and web origin. The application service may act for its reserved namespace: protect the credential like an operator credential, even though it is **not** a Synapse administrator token.
4. Keep both frontend settings from the previous section and additionally set **`VITE_E2EE_ACCOUNT_ENABLED=true`**. Restart the local API and rebuild/restart Vite. Open `/secure-messages` in a fresh profile and explicitly connect using a current Incommon session. No Matrix password is needed. Blocks, DM privacy and group invite preferences are checked for a managed contact/roster, including on re-check. Add contacts by their existing Incommon username; an account must already have opted in. Account identity, Matrix device trust, recovery and room membership are distinct.
5. A recent sign-in or the app's step-up confirmation is required to mint a device session. No refresh token is returned. The client can recheck its binding; a revoked Incommon session cannot issue another relay token. An independently copied Matrix user token can still work until its upstream expiry (up to ten minutes). Joining on a new browser does not automatically verify that device.
6. Reset only after warning the owner. Reset provisions a different Matrix ID, signs out the old Matrix identity on the homeserver, and retires the old Incommon binding after confirming the replacement login. It does not recover old rooms/keys, decrypt old messages or delete other people's copies. Reconnect and verify contacts before sending. If the broker or database is unavailable during rotation, reconnect to check the authoritative current generation: the two separate services cannot commit atomically.
7. Run `./pilot.sh bound-stop` to stop the stack including the private gateway. Ordinary `start` / `stop` targets are for the unbound pilot. Backend and frontend bound-account flags default off.

This is not federation or public app registration. An untrusted request can never specify an upstream URL, a Matrix device ID or the identity to impersonate. The backend generates IDs, insists on a **newly created** Matrix user, and returns only a short-lived device token for the caller. A deployment operator or a compromised AS token remains a powerful adversary: require independent device verification and do not claim server-controlled software or a compromised endpoint is trustworthy. Other Matrix clients with a valid user token are not governed by Incommon's client-side send checks.

References: [Matrix application-service registration and scoped login](https://spec.matrix.org/latest/application-service-api/#server-admin-style-permissions), [Synapse application services](https://element-hq.github.io/synapse/latest/application_services.html).

### The relay alone does not configure the web document

Before enabling an additional deployment, inspect the **actual response** serving `/secure-messages`. The unmodified standalone Caddy application templates use the ordinary SPA script policy: they are not an enabled secure-inbox host. The Vercel/nginx candidate has a distinct document policy for Rust WASM, but an ordinary HTTPS scheme source in `connect-src` is not an exact relay pin. Configure only the secure document to allow the required WASM compilation (never JavaScript eval), and permit only the application's required origins and the specific HTTPS relay. Verify `application/wasm`, actual compilation, refusal on an untrusted or service-worker-controlled document, direct entry and navigation from the SPA on the built client. The private broker must never be in the browser's network policy. Do not copy the loopback HTTP exceptions into a public deployment.

## Repeat the local relay release check

Use only synthetic accounts. The regular `./pilot.sh check` is read-only. The **disposable** gate below creates a fresh managed Matrix account locally, opens a device session via the private broker, checks that the public relay recognizes the expected device, signs it out, and confirms that the old session no longer works. It neither sends a chat message nor validates browser encryption.

- **Clean disposable Docker runner:** run `python3 deploy/e2ee/test-bound-state.py`, followed by `cd deploy/e2ee && ./pilot.sh bound-start && python3 check-bound-gateway.py --disposable-fixture`; finish with `./pilot.sh bound-stop`. Do not point the command at a retained pilot or a production service. The [relay CI job](../.github/workflows/e2ee-relay.yml) uses a clean checkout and digest-pinned images; it does not deploy. A green run verifies the gateway and session contracts, not full E2EE.
- **No Docker, Linux/macOS, isolated local machine:** use Python 3.12 in a disposable virtual environment with `matrix-synapse==1.167.1` installed from PyPI, and the upstream Caddy `v2.11.9` executable with its published release checksum verified. From the repository root run `python deploy/e2ee/check-native-stack.py --caddy /absolute/path/to/caddy`. It loads this repository's Synapse and Caddy configurations, remaps container paths into a private temporary directory, binds all three ports (18007, 18008, 18009) to loopback, and stops its services on exit. This alternative exercises real service binaries, but not Docker network isolation, image digests, host TLS, or a production deployment.
- Add `--serve` to the native command only for a coordinated local application/browser test. It prints a temporary **path**, not a token. Pass that path to the same isolated Fastify process via `E2EE_MATRIX_AS_TOKEN_FILE`. The app and browser must share the services' loopback network. Never publish that directory, its contents, or the database as artifacts. The fixture stops on interruption or after one hour.
- Switching between `start` and `bound-start` (or running either stop command) removes orphaned containers from this **dedicated** Compose project; it does not erase the operator's state. Restored bound registrations must match their private token file and the exact offline namespace policy. If validation fails, restore **both** files from the same backup. Do not repair a retained registration by silently generating new credentials.

## Dedicated mapped-conversation cutover fixture (experimental)

The ordinary-message migration candidate uses **another** gateway and homeserver state; the original pilot recipe is intentionally not an enabled mapped-conversation deployment. Use a fresh, synthetic database and explicit cutover flags. Never copy a production database, room credentials or the original pilot state into the fixture.

- Without Docker, run the native release fixture with `--cutover --serve`. It selects the always-fenced `cutover.Caddyfile` and expects the test API listening at `127.0.0.1:3000`.
- For a disposable Docker test, use `./pilot.sh cutover-start` with `PILOT_CUTOVER_UPSTREAM` pointing to the private API endpoint reachable **from the gateway container**. The project is distinct from the original pilot; state is in `.state-cutover/` and the AS token file is `.state-cutover/bound/as-token`. Do not publish the private broker or forward Docker/container ports publicly.
- Set `E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED=true` only in the matching local API, with the regular bound relay enabled and pinned public/internal origins, and with the compatible local frontend build enabled. The option defaults off. Actual room creation verifies the dedicated gateway's fixed readiness marker; this detects accidental use of the original gateway but does not prove that the deployed proxy configuration is secure.
- **Rollback:** stop admitting encrypted sends by disabling the API flag, not by replacing the dedicated gateway with the original pilot gateway. Do not mount `.state-cutover/` into an older or alternate unrestricted gateway. Legacy plaintext fences remain one-way; users do not regain old plaintext write functionality when this feature is disabled. A network fault or API restart must not redirect a room send to Synapse directly.

The dedicated gateway forwards normal encrypted timeline writes (v3/r0) only to the API's mapped-send bridge, even with its rollout flag disabled. Unmapped or stale generation sends are refused; the bridge obtains the actual user/device from the private upstream and checks the database's locked current room/roster before forwarding a strictly bounded, protocol-shaped encrypted body. The browser gateway directly admits a limited set of Matrix synchronization, membership, recovery and verification operations; clear `m.room_key`, `m.forwarded_room_key` and `m.secret.send` to-device writes are not admitted. It cannot certify an arbitrary custom Matrix client, prevent a compromised endpoint from disclosing plaintext, or inspect whether user-supplied ciphertext-like bytes really encode an end-to-end encrypted message.

An authorized dispatch is durably reserved under the conversation lock, checked again before network dispatch, then stays locked while awaiting the private relay. A confirmed result clears the reservation. An uncertain transport failure or process interruption keeps the marker and quarantines that generation. Do not clear the marker by hand or replay a send in an invalidated room. PostgreSQL and Synapse are not one distributed transaction: previously admitted ciphertext can arrive after a later membership or identity change, and already-delivered ciphertext/keys cannot be recalled. No new ciphertext should be admitted to the invalidated generation. A fresh generation requires renewed consent; prior history is not migrated.

Run `python3 deploy/e2ee/test-cutover-gateway.py --caddy /absolute/path/to/caddy` to independently exercise the actual pinned gateway against disposable loopback upstreams. This is a route-contract check, not a cryptography test. The complete mapped-conversation flow also requires the real PostgreSQL, API, Synapse and browser fixture and separate production deployment checks.
