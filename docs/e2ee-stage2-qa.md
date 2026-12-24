# Secure inbox: recovery, membership and encrypted file acceptance

This is a release checklist for the **separate experimental inbox**. It is not a cryptographic audit, a production status page or evidence that regular Messages have been migrated. Do not copy real accounts, passwords, recovery files or chat history into a test.

## Setup

Start with [the two-browser fixture](e2ee-pilot-qa.md) and [the isolated gateway](e2ee-self-host.md). Use a fresh PostgreSQL database, the real Fastify authentication flow, a disposable Synapse behind its local Caddy gateway, a production build of the web client and its scoped WASM policy. Use independent browser storage for A (sender), B (recipient), C (another group member), D (nonmember) and B2 (B on a clean device). A new tab in B's existing profile is **not** a new device. Create a different arbitrary canary string and file for each run. Admit only loopback network destinations and keep test credentials in memory. Do not record HAR, authentication responses, request bodies, recovery downloads or raw console output in CI artifacts.

## Pass conditions

| Scenario | Expected observation |
| --- | --- |
| Account linkage and session separation | The active Incommon account chooses its own enrollment. A local sign-out or account switch clears the earlier conversation, decrypted draft and recovery UI; the next account cannot reopen it without the appropriate binding and credentials. If independent Matrix credentials or additional operator setup are required, say so. No claim about immediate remote logout without a timed test. |
| First device | Show an explicit recovery setup gate before the first send; generate the secret on the device. Require the user to save it and acknowledge it. Do not submit the recovery secret or file to either identity server as plaintext. A cancelled save or failed write must not imply a usable backup. |
| Backup and recovery on B2 | Send A→B while both are verified. Wait for the SDK's active backup and for at least one backed-up room session before restoring. In a clean B2 profile, wrong key cannot unlock the inbox, show the canary, replace the backup or silently reset the identity. With the correct saved key, test the user's actual visible historical message, not merely a success toast or a nonzero import count. Distinguish a missing backup, unavailable server and imported-but-withheld history. |
| Lost key / reset | An explicit destructive reset discloses what becomes unavailable and needs separate confirmation. On a clean device, the old recovery key cannot unlock a newly configured backup. Existing contacts must verify changed identity before sending again. A reset cannot recall plaintext already downloaded by an entitled user or erase their local store. |
| Membership | A creates a private group with B and C. Before members accept/verify, sending stays blocked. Verify all pairs required by the actual policy, then send a new canary to the complete roster. B and C read it independently, D is not a member and receives no event. If the roster is immutable, leave/change must close sending; it is not dynamic removal/rekey support. Do not claim safe history transfer to new members just because the group sends a first message. |
| Attachments | Use a known, small local file with a unique filename and byte marker. Send it through the real composer. The original bytes, filename and descriptor must not appear in the raw media object or clear room event; original bytes and chosen name must round-trip on the recipient after verification. Block a download by withholding the test media: no partial or stale download is saved as a success. Check that the ordinary upload endpoint, server image processor, thumbnails, push and preview services are not used by the secure composer. |
| Failure, accessibility and privacy | Disabled config or unsupported browser means no credentials and no fallback to plaintext. The secure workflow should fit a phone, present decisions in the selected language and make destructive choices distinguishable. Sample *fixture-only* console, network and service logs for the private canaries. Report booleans and counts, never content, credentials, recovery material or identifiers for real people. |

### Interpreting a backup

The pinned `matrix-js-sdk` distinguishes the current backup version (`getKeyBackupInfo`), its identity trust/matching key (`isKeyBackupTrusted`), the uploader's active version (`getActiveSessionBackupVersion`) and room sessions imported (`restoreKeyBackup`). None of these alone demonstrates that B2 can display a historical message. Saving a recovery file is not proof every message has already been backed up. Server-held encrypted objects still reveal metadata such as sizes and timing.

## Verification record

**2026-12-23, stage-2 changes on PR #75 base `284aa741`: integrated Chromium scenario passed.** Built the web app with both pilot and account-binding flags on. Started actual Fastify, fresh PostgreSQL with migrations, native Synapse 1.167.1, and the repository’s Caddy browser and private broker gateways on loopback. Used one browser process, independently isolated device profiles, synthetic accounts only, and no production services. The previously built flag-off and legacy UI checks also passed against the local Caddy gateway.

| Integrated check | Observed result |
| --- | --- |
| Enrollment | Four distinct Incommon accounts received separate managed Matrix identities/devices without typing Matrix passwords. Each had to download its own recovery file and acknowledge saving it before the workspace appeared. |
| Group policy and consent | Group lookup was refused before mutual follows. After following via the real API, A invited B and C, each accepted, and all three pairs compared matching seven-emoji verification sequences. Before verification the composer was disabled. The unrelated fourth account received no invite or message. |
| Text and files | All three read the same group message; the independently fetched server event was `m.room.encrypted` and contained no message canary. One opaque upload through the actual gateway contained no original bytes; B explicitly downloaded the exact file bytes with the original filename. |
| Recovery | Waited for at least one backed-up room session. On a clean B2 profile a valid recovery file belonging to A did not unlock the inbox. B’s file restored past text. That text was **hidden by default** and required explicit opt-in; its sender was marked **not verified**. Unattested historical file downloads were not offered. This is intentionally different from a verified live message. |
| Reset | On B3, a new profile with the original Incommon session, the destructive button was initially disabled and required typing the confirmation. Reset created a different Matrix identity with an empty room list and a new recovery file; the old session token returned HTTP 401. On clean B4, the pre-reset recovery file did not unlock the replacement identity. |
| Privacy and phone layout | No original test message, file bytes/name, or recovery string occurred in monitored web requests; no known secret or canary in sampled browser console. At 390px there was no horizontal page overflow. Checks report pass/fail without retaining HAR or raw credentials. |

During testing, the original shared request budget closed legitimate inboxes mid-download for three members on one IP. After separating the enrollment, directory and heartbeat budgets and coalescing UI-only checks, the **same test reached download, recovery and reset**. Cryptographic operations use the maintained Matrix SDK and its Rust/WASM component. These are engineering acceptance results, not a security certification.

**After public-origin pinning:** reran the *full* managed UI scenario using `E2EE_MATRIX_PUBLIC_ORIGIN` set to the exact browser gateway and both frontend flags enabled. The stage-2 working tree was based on `284aa741bbb2910220883a9a1eac8bf062586494`; the actual served build used `index-BSu8KO3p.js` and `matrix-VSDnocuB.js` (SHA-256 `2076c1b5c4367a54607941e1229c86bc28580c2e230d6c28ef811611e0111391`). Chromium was 158.0.8127.0. Group, media, fresh-device history and typed reset all passed again. A simulated unavailable media fetch showed a visible failure and yielded **no download**, rather than a partial or empty file. The same run checked the actual test message, file bytes/name, saved key strings, binding values and Matrix tokens against the sampled local service logs; none appeared.

A separate real API check supplied a mismatched expected public origin for enrollment and reset. Both returned HTTP 403 with no credentials. With the correct origin, the account and device were issued successfully, the previously established binding remained active after the rejected reset, and the token authenticated to the intended homeserver. This was not a public deployment or a claim that hosted production assets have the same digest.

**Still outside the evidence:** Firefox, WebKit and physical mobile hardware; dynamic group membership/rekey, attachment scanning or a generalized push/logging audit; recovery after the service or all recovery material is lost; restoration of sender authenticity for unattested history; hardening against a compromised browser or deployment. Previously downloaded files and messages cannot be recalled by reset. Ordinary Messages and history, calls, bots and other private surfaces were not migrated by this test.

### Repeat the disposable browser smoke (native Linux fixture)

The local acceptance harness `scripts/e2ee-local-fixture.sh` builds the current web checkout in production mode, starts a **new disposable** PostgreSQL database and all migrations, starts the real API, serves the SPA on loopback with a separate secure-document CSP, starts the pinned native Synapse/Caddy fixture, then runs the Chromium smoke script. It does not publish the build, register real accounts, use connected infrastructure, or reuse any existing database. It discards inherited service credentials and refuses checkout-local `.env` files; the temporary data/logs are removed on exit. Use a clean non-root Linux checkout with locked dependencies and the Prisma client generated, plus the following locally installed executables (paths must be absolute):

```sh
export E2EE_LOCAL_SMOKE=1
export E2EE_LOCAL_PG_BIN_DIR=/path/to/postgresql/bin
export E2EE_LOCAL_SYNAPSE_PYTHON=/path/to/synapse-venv/bin/python
export E2EE_LOCAL_CADDY=/path/to/caddy
export E2EE_LOCAL_CHROMIUM_PATH=/path/to/chromium
# Optional: extend the smoke with supported additional file and fresh-device recovery checks.
# export E2EE_LOCAL_SMOKE_EXTENDED=1
# Required only for an embedded/native PostgreSQL without createdb:
# export E2EE_LOCAL_PG_NODE_MODULE=/path/to/node_modules/pg
# Required only if the PostgreSQL native binaries use a separate library directory:
# export E2EE_LOCAL_PG_LIB_DIR=/path/to/postgresql/lib
bash scripts/e2ee-local-fixture.sh
```

Install Synapse and Caddy at the exact versions pinned in `deploy/e2ee/compose.yaml`, `deploy/e2ee/bound-compose.yaml` and the fixture helper (which rejects mismatched versions). The fixed local ports must be free: 3000, 3001, 49374, 18007–18009. Do not enable browser debug logs or reuse this helper to connect to a real account. The separate web CSP allows only loopback connections needed by the test and grants WASM evaluation only for the secure-inbox document; the pilot build omits service worker registration. The synthetic browser sessions are disposable. A smoke pass proves only the particular covered workflows, not the security of every message type or any deployment.

**Assurance fixture result (2026-12-24):** the repository wrapper above exited successfully in Chromium with the native pinned Matrix stack, fresh migrated PostgreSQL, the actual Fastify app (test-only local PostgreSQL transport), and the production-mode Vite client. Two fresh browser contexts registered, downloaded and activated their own recovery keys, accepted a sealed room invitation, compared the two actual SDK SAS sequences, passed the room/device gates, and transferred a synthetic encrypted text event to the recipient. The wrapper removed its local fixture marker and temporary state. This run used no production credentials/services and retained no message text or recovery keys. It does not certify ordinary Messages, prior history, calls, any hosted deployment, or all browsers.

### Ordinary conversation cutover acceptance

The same isolated runner also supports a separate cutover test arm:

```sh
export E2EE_LOCAL_SMOKE_CUTOVER=1
bash scripts/e2ee-local-fixture.sh
```

This arm explicitly builds the cutover-enabled frontend, enables the broker's cutover flag only on the fresh local API and chooses the permanently fenced native Caddy gateway. It exercises two real normal-account sessions and a canonical private conversation: no legacy write path from creation, independent member consent, activation of the broker-created sealed room, the read-only mini window, real SDK SAS comparison and a new encrypted event delivered to the verified recipient. Reopening the ordinary thread must not show the encrypted event or a legacy composer. The runner also executes local PostgreSQL/Fastify integration tests for preexisting legacy history, scheduled publication, upload leases and presign denial, side-path writes, archive authorization after group membership changes, identity reset and mapped send reservations. These are separate checks; the browser smoke alone does not establish those database invariants.

**Verified local result (2026-12-24):** the two-account mapped cutover browser arm exited with a pass using Chromium 158, new PostgreSQL, actual Fastify, the production-mode Vite client and the pinned Synapse 1.167.1/Caddy 2.11.9 cutover relay. Both real SAS comparisons matched, an `m.room.encrypted` send returned success through the fenced gateway and rendered on the independent recipient; the submitted encrypted envelope contained no fixture plaintext marker. The database cutover and archive suites reported 7 passes, zero failures in the same fixture. External requests blocked: zero. Temporary fixture state was removed. This demonstrates the supported local workflow, not a report about a production deployment, every device, every kind of conversation, or an external cryptographic audit.
