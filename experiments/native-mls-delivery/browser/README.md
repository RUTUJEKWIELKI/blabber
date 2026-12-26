# No-homeserver browser MLS experiment

This **test only** sends real MLS messages between three Chromium profiles without a Matrix homeserver, Caddy, a public URL, a hosted provider, or application credentials. It does **not** make Incommon's ordinary messages end-to-end encrypted. It adds no live route, migration, production feature flag, CDN dependency, or change to the Matrix pilot. Each run uses synthetic identities and destroys its data.

## Run

From `experiments/native-mls-delivery`, install the delivery fixture (`npm ci --ignore-scripts`), then:

```sh
cd browser
npm ci --ignore-scripts
npx playwright-core install chromium --only-shell
node smoke.mjs
```

Alternatively set `CHROMIUM_EXECUTABLE_PATH` to an installed Chromium binary. The default database is in-process PGlite. On Unix, setting `MLS_TEST_PG_BIN` to a trusted local PostgreSQL installation's `bin` directory runs the same test against a fresh loopback-only PostgreSQL cluster; no production URL or existing database is accepted. Use Node 24. No external service is contacted during the test itself; installing dependencies or a browser can require network access.

## What the proof exercises

- Vite builds the device script for production. The harness serves the **pinned** `@wireapp/core-crypto` browser ESM, WASM and its worker from one loopback origin. No library code or binary is vendored in the repository. State is isolated in each browser profile. The test deliberately does not preserve the synthetic device's local database key across restarts.
- Two devices publish real MLS KeyPackages, claimed exactly once. A third creates the group via Wire's Rust/WASM library. The test sends commit and recipient-specific Welcome bytes through the sibling Fastify + SQL delivery fixture, then has each recipient process its Welcome. Each browser context is bound to a synthetic principal by the test runner, not by accepting an account ID from the device script.
- The first message decrypts for both other devices. The coordinator removes one using a real MLS commit. Both recipients process that commit; Wire reports that the removed device is no longer active. The remaining participant decrypts the next message. The removed participant is deliberately allowed to **retrieve the same ciphertext** from the fixture and does not decrypt it. Both random message strings are absent from the stored application envelopes. This is a functional check, not a cryptographic proof or an audit.
- The test runs with both PGlite and native PostgreSQL. All clients use the same Wire version, not independently implemented MLS clients. This does not measure production latency or verify Firefox/WebKit.

## Before real accounts or production

Use the existing application backend to authenticate accounts and resolve devices, distribute public one-time key packages and order encrypted envelopes in Neon. MLS does not prescribe a separate server process. It also does **not** authenticate a human account merely because a device presents a basic credential. The harness substitutes explicit test identities and a trusted roster and therefore is not a production authentication implementation.

1. Bind devices and their public credentials to the authenticated Incommon account, with an independently verifiable device identity or existing trusted-device approval. Require explicit verification after device/key changes. Enforce CSRF, revocation, per-account/device quotas and idempotent receipts on all write endpoints. Every active enrolled device needs a distinct MLS leaf; no shared private keys.
2. Tie `apps/server/src/secure-conversation.ts` consent and plaintext-write fences to a transport-neutral generation. Atomically authorize commits against the exact roster and device epoch; reconcile competing commits, handle at-most-once KeyPackage claims, duplicate delivery, offline devices, client/DB write crashes, dropped ACKs and safe retry. An initiation must not leave the old conversation blocked if the MLS service is unavailable. Never silently downgrade an already protected conversation.
3. Design encrypted attachment and recovery flows for MLS explicitly. Current `apps/web/src/lib/e2ee/recovery.ts` restores Matrix backups, not MLS state. Do not copy old epoch secrets or static group keys for convenience. Device loss/reset must use a fresh cryptographic identity, reapproval and rekey. Old history remains outside MLS; no retrospective encryption claim. Cleared devices cannot make others' previously saved copies disappear.
4. Exercise account login, revoke/replace, concurrent devices and removal across real browsers, authenticated receipt/revocation flows and encrypted files with isolated staging data. Review signed-client delivery/XSS, CSP, storage lifecycle, same-origin worker and WASM, metadata retention and traffic analysis. Browser E2EE does not protect against a compromised runtime serving modified client code. Complete review of the exact integration and dependency/license obligations before release.

Architecture references: [MLS architecture (RFC 9750)](https://www.rfc-editor.org/rfc/rfc9750.html), [MLS protocol (RFC 9420)](https://www.rfc-editor.org/rfc/rfc9420.html), [Wire CoreCrypto source](https://github.com/wireapp/core-crypto) and [browser playground](https://github.com/wireapp/core-crypto-playground). CoreCrypto is an independent GPLv3-licensed test dependency; no Wire hosted service or account is used.

## Optional attachment boundary proof

With the locked web workspace dependencies also installed, run `CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node attachment-smoke.mjs` (optionally with `MLS_TEST_PG_BIN` as above). The test encrypts a file with the existing maintained Rust/WASM file primitive, transfers one opaque object through a local synthetic storage fixture, encrypts the descriptor inside a real CoreCrypto MLS application event, and compares independently recovered file bytes/name on two recipient profiles. It does not use or implement the production storage ACL. See [the native attachment candidate and integration requirements](../../../docs/native-encrypted-attachments-stage.md).
