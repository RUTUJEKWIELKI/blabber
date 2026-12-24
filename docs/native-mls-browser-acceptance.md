# Native MLS pilot: disposable browser acceptance

This acceptance fixture checks the local-only native MLS fixed private-text DM candidate. It uses real Better Auth sessions, Fastify routes, PostgreSQL and the pinned browser Wire MLS implementation. **It is not a cryptographic audit, a production readiness endorsement or evidence that ordinary Incommon conversations are E2EE.** Do not point it at any hosted instance or database.

## Run the fixture

Use a clean checkout containing both the native backend and frontend changes, with the locked pnpm dependencies installed and the Prisma client generated. Install a local Chromium executable and PostgreSQL 16 binaries; Node.js, Python 3, OpenSSL and curl must also be available on `PATH`. Run from that checkout:

```sh
NATIVE_MLS_LOCAL_SMOKE=1 \
NATIVE_MLS_PG_BIN_DIR=/absolute/path/to/postgresql/bin \
NATIVE_MLS_CHROMIUM_PATH=/absolute/path/to/chromium \
bash scripts/native-mls-local-browser.sh
```

Optional environment variables:

- `NATIVE_MLS_LOCAL_RESTART_SMOKE=1`: run the isolated V2 native MLS generation-restart direct and mounted UI scenarios, in both client and API test mode. Leave unset for the original V1 acceptance scenarios.

- `NATIVE_MLS_PG_LIB_DIR`: PostgreSQL native shared-library directory, if required by the local distribution.
- `NATIVE_MLS_POSTGRES_MODULE`: absolute path to the installed `postgres` JavaScript module entrypoint (for an embedded PostgreSQL distribution without `createdb` and `psql`). The fixture does not install or download a driver.
- `NATIVE_MLS_SCREENSHOT_DIR`: existing absolute local directory for two screenshots of the synthetic desktop and 390px mobile test conversations.

The fixture strips inherited credentials, refuses checkouts with local `.env` files, checks that the fixed test ports are free, and creates a new password-protected database in a disposable local PostgreSQL cluster. It applies the checked-in migration SQL to the new database, starts a loopback-only Fastify API and test-mode Vite server, and removes only its disposable cluster and processes on exit. This is a throwaway schema fixture, not a production migration-history rehearsal. The Vite configuration's blank test document is middleware available only under this guarded configuration; there is no corresponding public production asset. Playwright intercepts and rejects HTTP requests outside the two loopback origins. No Synapse, Caddy, Matrix or hosted services are required.

The direct test (`apps/server/test/native-mls-dm-browser.mjs`) calls the real browser client API in two isolated Chromium contexts. It runs twice: once normally and once with a deliberately lost acknowledgement after a real accepted KeyPackage publication. The latter lets the coordinator claim and commit that package before the peer reloads, verifies the exact historical retry is accepted without replacing/extending the consumed package or duplicating the commit, and completes two-way encrypted sending. The UI test (`apps/server/test/native-mls-dm-ui-browser.mjs`) uses ordinary signup and onboarding, a canonical private conversation, the explicit experimental encrypted-chat link, visible fingerprint comparison, explicit bilateral consent and the mounted composer at desktop/mobile sizes. Both verify actual two-way encryption/decryption, reload and ciphertext-only delivery to the server. They refuse a wrong fingerprint, do not allow encrypted sending before the necessary consent/verification and check that newly encrypted text is absent from ordinary message history and outbound API POST bodies. The UI test deliberately sends one ordinary message first, then verifies that its unchanged legacy history remains separately available with a clear warning after both encrypted turns.

## Native V2 restart acceptance

The separate `apps/server/test/native-mls-dm-restart-browser.mjs` test exercises the actual V2 browser client and Fastify/PostgreSQL delivery. It checks a verified generation, exact same-generation application receipt retry, explicit fresh restart after a dropped successful response, a new immutable group identifier, independently repeated consent from both devices, and a distinct empty successor timeline. It verifies denial of stale and replayed proofs, stale parent/group, old signed package, prior generation receipt reuse and the old V1 route after V2 allocation. It deliberately drops a successful successor-generation application send acknowledgement, reloads and checks that the original opaque event is retained and exactly retried without duplication. It checks that old-group state cannot decrypt new-generation ciphertext (or that the old MLS group is absent), that both devices decrypt only new-generation text after restart and reload, and that no corresponding ordinary messages or plaintext HTTP canaries exist. The mounted UI additionally checks the explicit restart disclosure before confirmation, both fresh consent controls, empty successor timeline, genuine two-way successor text, 390px mobile reload and unchanged ordinary conversation. It does not claim cryptographic forward secrecy or dynamic membership support.

## Boundaries

The fixture runs the development server in test mode; it does not exercise a production bundle, live hosted services, Safari/Firefox, dynamic group membership, attachment encryption, multi-device recovery, all key-loss scenarios or every hostile-server protocol transcript. It cannot establish that the overall product or general-purpose native pilot is safe to enable on production. Keep the existing default-off and hosted-origin restrictions.
