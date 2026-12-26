# Native MLS hosted-release readiness and safe preflight

This document describes a **release gate**, not an enabled deployment. Native
MLS remains a guarded local candidate using the existing Fastify API, database
and private object storage. Public channels, public broadcasts, bots, live media
and linked Space/Project conversations are not automatically equivalent to
private human MLS. Existing plaintext is not retroactively encrypted.

## Aggregate-only preflight (no migration, no activation)

`scripts/native-mls-release-preflight.mjs` is separate from the
[disposable conversion rehearsal](native-mls-existing-required-runbook.md).
It works with the schema through
`20261224150000_secure_conversation_generations` (40 migrations) as well as
additive native MLS migrations. It accepts **no arguments** and has no apply
mode. Use a dedicated SELECT-only database role on an approved disposable
snapshot or an explicitly authorized production read; supply its credentials
through the operator's secret configuration, never a message, CLI argument or
committed environment file. On hosted URLs TLS is required. Prefer verified
TLS with the provider's expected hostname and trust configuration.

With the repository's existing dependencies installed and the Prisma client
generated, run from the project:

```sh
cd apps/server
RUN_NATIVE_MLS_RELEASE_PREFLIGHT=1 node --import tsx ../../scripts/native-mls-release-preflight.mjs
```

The program uses the existing database adapter, an explicitly read-only,
repeatable-read transaction, fixed aggregate queries, a 10-second statement
timeout, and a 2-second lock timeout. If credentials, expected baseline schema,
or a discovered candidate schema are not usable, it fails with a generic
message rather than emitting a partial result. Do not repair an error by
granting write permissions. No operator credentials, account names, row IDs,
keys, message text, attachment URLs, raw driver errors or payloads are emitted.
Identifiers needed for joins stay within PostgreSQL. Do not turn on raw
database-query or driver debug logging in the operator environment.

Interpret the one JSON report as follows:

- `migrations` counts applied/unfinished/rolled-back migration records. It
  does not verify each migration checksum; use the normal migration audit
  and schema comparison separately. Any unfinished migration is a stop.
- `baseline` counts eligible-shaped private ordinary DMs/groups, physically
  fenced versus unfenced, Matrix bindings and inconsistent unfenced Matrix
  selections, excluded private linked/channel/live/bot and public scopes,
  malformed or oversized rosters, pending participant states/join requests,
  unsupported roles, unavailable accounts, owner-to-owner blocks, outstanding
  legacy upload leases, future schedules and due-but-unclaimed schedules.
  Publication of a due message requires an exact matching side-row claim;
  a timestamp alone is not delivery. The blocker buckets can overlap.
- `candidate` uses known table existence checks. **Null means absent schema,
  not zero rows.** Installed tables yield counts only; no binding key, group
  ID, ciphertext or permission is returned. A not-revoked device row is not a
  verified device or evidence that a user holds the key. An active V3 head is
  database metadata, not client-side cryptographic readiness. The original
  capacity high-water counts are monitoring hints, not a new cap or permission.
- A zero blocker count is necessary but not a rollout authorization or proof
  of all-device readiness. If the count unexpectedly changes, re-run the
  preflight during the controlled maintenance window before an operator decides
  whether to proceed. No global freeze can fix incompatible devices, unaccepted
  invitations, unsupported content, pending legacy upload leases, or a stale
  hosted client.

A role used for this task needs read access to the named metadata tables and
columns in the script. It does not need access to message content, personal
profile fields, tokens, private keys or sensitive media payloads. Scope privileges
as narrowly as the database/provider supports.

## Scoped document and explicit isolated hosted preview

The candidate no longer requires loosening every workspace document's CSP.
The ordinary Messages thread offers a hard-navigation entry to the existing
`/secure-messages?native=true&thread=true&conversation=<id>` document when
needed. It reuses the canonical thread's account/membership checks and never
mounts an ordinary or Matrix composer in the isolated native thread. The
original document is immutable for route-boundary decisions; preload does not
activate a navigation. A transition into or out of the protected document
requires a real browser navigation, not a local route change. Normal SPA
navigation within the ordinary workspace remains unchanged.

The Vercel CSP permits WASM execution through `wasm-unsafe-eval` only on the
scoped `/secure-messages` document. JavaScript `unsafe-eval` is not allowed.
That document is non-cacheable, not indexed, and disallows framing/referrers.
The `/sw.js` script has explicit non-cacheable same-origin response headers.
A native preview build emits an inert root-worker script and does not register
a new application worker. A previously controlled document cannot start
cryptography even after unregistering. Users can actively retire only the
known exact first-party root `/sw.js` registration; other scopes, caches and
local keys remain intact. An explicit reload must create a separate genuinely
uncontrolled document. Offline app-shell caching and browser push are not
available in the isolated native preview; this is deliberately disclosed.

A separate hosted **Preview-only, synthetic-data, V3 text** gate is now
implemented. The deployment's canonical generated HTTPS URL is derived from
Vercel's system-provided `VERCEL_URL`. The browser must use that exact origin
for both the document and native API. The server independently verifies actual
PostgreSQL database and login role and an immutable isolation marker before
mounting any preview auth, route or service. The marker is never created by
startup or the ordinary migration. Production and custom targets remain denied;
legacy native versions, Matrix, existing-thread freeze, wide16, recovery archive
and media are not enabled in hosted preview. Local HTTPS retains its separate
bounded text and media fixtures. This is not a production availability claim.

Do not globally add `unsafe-eval`, disable CSP, accept arbitrary origins,
trust a previously controlled document, or weaken the one-way plaintext fence.

### Preview provisioning checklist (after local tests)

- Use a separate **empty** PostgreSQL database and login role both named
  `incommon_e2ee_preview_<32 lowercase hex characters>`. Never use the
  production database, its role, a data-bearing clone, or production credentials.
  Apply the reviewed complete migration chain only to that empty database.
- Automatic deployment for the native research branch is explicitly disabled
  in `vercel.json` until isolated credentials are reviewed. Manually request
  the exact protected preview commit only after provisioning.
- Use Vercel project/branch-specific **Preview** environment variables, not
  project-wide or Production variables. Use a protected generated `.vercel.app`
  deployment URL, never a production alias. Explicit preview opt-in allows only
  text and native-required-at-birth policies. Set server preview/device/DM/restart/
  group/required pilot flags to `true`, and browser preview/DM/restart/group/
  required flags to `true`. Other native and Matrix flags remain off.
- The isolated DB URL is the dedicated role's authenticated TLS connection.
  `E2EE_NATIVE_MLS_PREVIEW_DB_ID` is the corresponding database suffix;
  `E2EE_NATIVE_MLS_PREVIEW_AUTH_SECRET` is a new independent 64-hex-character
  secret. Configure both through the protected deployment secret store, not
  source control or chat. `BETTER_AUTH_SECRET` is the explicit non-production
  placeholder `preview-only-use-separate-auth-secret`; the server uses the
  independent secret instead. Set `BETTER_AUTH_URL`, `CORS_ORIGIN`,
  `POLAR_SUCCESS_URL` to `https://preview.invalid` (overridden only by the verified
  generated origin), `POLAR_ACCESS_TOKEN=preview-no-polar`, `WORKER_DISABLED=true`.
  Leave VITE_SERVER_URL unset so the browser uses the same deployment origin.
  Reject all inherited live DB alternatives, storage, Redis, realtime, email,
  OAuth, push, LiveKit, Neon auth, telemetry and other provider credentials. Use
  only synthetic `@example.test` accounts. Confirm the preview target and
  scoped variables without displaying secret values.
- After the exact deployment URL is known, the authorized operator seeds the
  immutable `native_mls_preview_isolation` marker with the exact database ID
  and generated HTTPS origin **while the database is empty**. The marker does
  not set any chat policy. Independently enable the local preview birth policy
  only on that isolated database if the intended test is mandatory native V3.
  Existing-policy and wide16 enablement are prohibited there. Do not touch the
  real production database or its policies. A mismatch fails startup; fix the
  staging setup rather than bypassing the guard.
- Open two independent synthetic accounts on the protected exact deployment.
  Inspect the final response CSP and no-store headers (direct link and SPA entry),
  confirm no controlling worker, verify device fingerprints and send/receive
  real text in each direction. Scope this hosted preview test to text; local
  HTTPS media tests do not establish hosted media-provider readiness.

## Executable local HTTPS boundary probe

`scripts/native-mls-hosted-boundary.browser.test.mjs` runs real Chromium on
one ephemeral HTTPS **loopback** origin. A one-day synthetic certificate is
trusted in that disposable browser by its exact SPKI only. The test serves
the exact current CSP values from `vercel.json` and the actual
`apps/web/public/sw.js`; all documents and data are synthetic. It does not
run the application crypto engine, hit an external URL or use real accounts.
Run the probe with the existing Playwright dependency:

```sh
CI=true NODE_ENV=test RUN_NATIVE_MLS_HTTPS_BOUNDARY=1 \
  node --test scripts/native-mls-hosted-boundary.browser.test.mjs
```

Set `NATIVE_MLS_CHROMIUM_PATH` to an installed Chromium executable for a
disposable external test binary. The exact current observed boundaries:

| Actual real-browser action | WASM compile | Root worker |
| --- | --- | --- |
| Fresh direct Home | denied by document CSP | no controller |
| Same-document Home → Messages | denied by unchanged CSP | no controller |
| Fresh direct ordinary Messages thread | denied by CSP | no controller |
| Fresh direct scoped secure-messages | allowed | no controller |
| Prior ordinary worker installed, then direct ordinary Messages | denied by CSP | still controlled |
| Prior ordinary worker installed, then scoped secure-messages | allowed | still controlled |

The result is a **boundary demonstration**, not an all-chat E2EE test.
The existing actual MLS browser fixtures cover the cryptographic and ordinary
message paths on loopback; the HTTPS probe demonstrates why their successful
result cannot be mechanically interpreted as a compatible hosted upgrade.

A separate actual built-app HTTPS loopback fixture now exercises the old
root worker, the explicit retirement action with preserved unrelated Cache
Storage and IndexedDB, real hard document transitions, independent device
verification, bidirectional native text and byte-exact encrypted attachment
round trips with reload, and the flags-OFF restart that keeps the plaintext
fence closed. It passed locally. This is genuine TLS/browser/PG/storage
fixture evidence, not an actual Vercel preview service or production test.

## Limited production-compatible candidate (not rollout authorization)

The production-specific candidate is a separate, default-OFF build/runtime
audience pinned to the exact HTTPS origin `https://www.incommon.rocks`. It
does not inherit Preview's synthetic database admission. The candidate is
restricted to native MLS V3 text in the dedicated secure-messaging document
for one existing accepted private two-person DM, with two distinct active
operator-approved accounts. An additive admission table remains empty by
default; the session's account and approved conversation must remain in the
durable authorized scope of each transaction. It requires real session
authentication, device enrollment, independently verified devices, and
shared fail-closed Redis rate limits. Even a successful local production-mode
artifact build does not authorize deploying it or enabling it for real accounts.

The hosted candidate emits an inert root service worker for the whole origin,
not only the approved conversation. Thus enabling that build is an
application-wide offline/PWA/push compatibility change even before admission.
Obtain explicit scope approval and verify ordinary nonparticipant behavior;
prefer a reviewed selective retirement mechanism before a limited real cohort.

**This is not E2EE for ordinary Messages.** Ordinary conversation birth and
delivery are deliberately unchanged. No historical plaintext is converted
or relabelled; the ordinary DM remains writable with server-readable messages.
Native encrypted payloads are separate and do not appear in that history. The
required birth policy must remain OFF, the existing-conversation policy
disabled, and the wide-capacity policy OFF. This candidate does not include V1/V2, Matrix, encrypted media,
encrypted-history archives, mandatory device onboarding, private group chats,
or irreversible conversion. Keep linked Spaces and Projects outside the scope.

### Release gate for this candidate

- Run the exact locked-commit client/server tests and synthetic Vite build
  regression. It verifies the ordinary OFF artifact, the existing Preview
  candidate, and the exact-origin production candidate with executable native
  WASM and an inert service-worker artifact. Invalid deployment metadata,
  cross-origin API configuration and unsupported feature combinations must
  be rejected. No hosted account, database or API is used by this build test.
- Before production activation, perform an actual authenticated staging test
  of the same scoped document/runtime behavior on an approved protected
  host. Do not remove deployment protection in order to manufacture a pass.
  Test freshly loaded vs SPA-navigated documents, previously installed PWA
  service workers, multiple tabs, cache, real browser CSP, and incompatible
  or stale clients. An inert new worker alone does not establish that an old
  controller has retired.
- Start the proposed first cohort with two consenting participants using
  separate browser profiles/devices and a private text-only conversation.
  Prove signed enrollments, independently checked fingerprints, bidirectional
  text and refresh/reconnect behavior, revocation, rejection of unauthorized
  accounts, lost responses and retry safety, retention and recovery. Confirm
  that plaintext, private keys, drafts and recovery material never appear in
  the transport or server logs. Check ordinary sending with a nonparticipant
  and with both pilot flags OFF. Also verify the empty admission table,
  revoked consent, a third account, and a different existing DM all deny
  native operations. Do not promote broader capabilities from
  this text-only result.
- Rehearse a stop-enrollment and compatible-read/recovery procedure before
  activating the cohort. The current text candidate denies native operations
  when the cohort is revoked or the build gate is off; it does not yet
  guarantee a compatible read-only recovery path. Do not use it for important
  messages or promote it to mandatory E2EE until that gap is closed. Never
  respond to a failed encrypted send by switching to plaintext. Do not enable
  either durable one-way policy to stage the pilot.
- Record the actual hosted commit, relevant headers, test evidence,
  limitations, independent security/cryptographic and dependency review,
  and explicit operator approval before any activation. A CI pass, a
  health endpoint, a locally simulated Vercel environment, or applied
  database migrations does not by itself satisfy this gate.

## Ordinary DM lifecycle acceptance (separate from the production text pilot)

The #86 tree exposes only the parallel, approved two-person experiment in
production-compatible mode. To promote it into the ordinary Messages path,
the room must be admitted by a durable lifecycle policy, not by a client
toggle or by changing the existing experiment's flags. Before exposing this
to any real account, require evidence of all of the following:

| Gate | Required result |
| --- | --- |
| Ordinary thread before closure | Existing messages are visibly server-readable/plaintext, no E2EE status is asserted, and attempted encryption setup alone does not close ordinary sending. |
| Signed activation | Independent devices verify all fingerprints and consent to the same current roster/generation. Separate fresh step-up approval acknowledges irreversible closure. The first approval never closes a room on its own; the last valid approval atomically records the boundary and only this conversation switches transport. |
| Concurrent ordinary writers | Recheck durable fences after locking the room; direct API, old idempotency receipts, edits, forwarding, scheduled worker, upload leases and old application bundles cannot write plaintext after closure. Preserve the existing archive audience. |
| Verified closed thread | Existing canonical Messages link reaches the encrypted view; stale DTO, blocked CSP, old service worker, offline, refresh, account switch, and unsupported client never return a plaintext composer. Clearly identify history that was previously server-readable. |
| Confidentiality and integrity | Two independent authorized device contexts send, read, and reload real encrypted text. Confirm opaque transport/DB and no plaintext in generic logs, errors, search, real-time payloads, notifications, or storage. Current membership and session checks reject outsiders and revoked devices before replay or challenge acceptance. |
| Membership, device, and capacity lifecycle | A removed member's previously unused read/send proof is refused; surviving users must verify a new generation. New participants/devices cannot inherit old plaintext or encrypted history. Exercise limits and a safe generation transition at the envelope cap instead of pretending the bounded local journal supports unlimited history. |
| Read/recovery while paused | Separate admission of new rooms/enrollment from compatible access to an already encrypted room. Test loss of keys, replacing a device, explicitly acknowledged backup/restore, operator pause, rollback and old app behavior. Never reopen the ordinary writer or silently claim recovered history authenticity. |
| Attachments and other features | Test actual selected-host private object-store ACL, signed ciphertext upload/download, byte equality, retired objects/revoked access, quota and expiry. Treat features outside this proof (files, groups, linked Spaces/Projects, channels, bots, calls, search, reactions, notifications) as separate compatibility requirements, not automatic guarantees. |
| Hosted client and operation | Confirm actual protected-host login and cookies, canonical authority/Origin and same-origin API, scoped CSP/WASM, old worker retirement and fresh uncontrolled document, as well as unaffected PWA/push and ordinary nonparticipant behavior. Keep the existing deployment protection. Require private, independent security and dependency review before first real activation. |

An additional local regression arm for the two-person ordinary existing-DM
lifecycle uses the shared disposable loopback browser fixture. With its
documented absolute local PostgreSQL/Chromium executable paths, select
`NATIVE_MLS_LOCAL_SMOKE=1 NATIVE_MLS_LOCAL_CUTOVER_SMOKE=1
NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY=1` and run
`bash scripts/native-mls-local-browser.sh`. It keeps all global native
policies disabled. The fixture creates real synthetic browser sessions and
uses the local SQL consent capabilities as test instrumentation (mounted
production consent endpoints have independent server tests). It verifies
independent devices, performs unanimous per-thread closure, stops new
enrollment and withdraws both accounts' general consent while retaining
converted-room capability, sends and reloads
real native text, checks the separate read-only legacy archive and rejects
old writers and revoked-device proofs. It checks permanent retirement
after leave/rejoin and that a sibling ordinary room continues to send. The harness strips cloud credentials and rejects external
network requests. The larger existing required, group/media, device
replacement, archive and existing-conversion fixtures cover separate cases.
Neither this arm nor any local fixture substitutes for the hosted release
gate or demonstrates complete production E2EE.

## Required hosted staging verification (not completed by this probe)

After a separate reviewed design for production-safe runtime origin pinning,
dependency provenance/licensing, scoped executable WASM, telemetry isolation
and worker upgrade has been approved:

1. Build the production-compatible client and server from one exact reviewed
   commit; provision only synthetic users, a disposable database branch,
   isolated exact HTTPS staging origin and private test storage. Use the same
   relevant runtime headers, cookie rules, library/WASM artifacts and API
   origin as the intended host. Keep ordinary production birth and existing
   policies disabled.
2. On two independent physical/browser profiles and on the smallest supported
   mobile view, visit the old ordinary build and install its root PWA worker.
   Upgrade on the *same* origin. Confirm that the old controlled document
   cannot begin native enrollment or plaintext delivery after a fence.
   A reviewed update/worker retirement/reload path must provide an uncontrolled
   or independently audited document before crypto starts. Preserve explicit
   user intent and make drafts/keys/history consequences clear. Test both direct
   `/messages/:id` documents and Home/Settings/Explore → Messages navigation,
   back/forward, hard refresh, multiple tabs, offline/PWA restore, and a
   verification dialog that spans navigation. Assert actual CSP enforcement
   from the real document, not just HTTP header text or JavaScript stubs.
3. On the staged database only, rehearse compatible readers, required birth
   and existing freeze/markers. Exercise signed device enrollment and real
   independent fingerprint verification; create a private request, accept it,
   send and decrypt text and a byte-exact private file bidirectionally; repeat
   with multiple independent endpoints, accepted roster changes, revoked
   device, lost ACK, interrupted journaling, retention and recovery. Confirm
   no plaintext, filename, key, draft, recovery secret or raw exception reaches
   HTTP payloads, logs, generic telemetry, notification previews or storage.
   Confirm that the real private storage policy disallows public object reads,
   old devices and membership changes; use only the operator-approved test
   account/provider scope.
4. Test no-downgrade with stale documents, old APIs, competing requests and
   incompatible binaries. A closed actor may become unavailable, but the
   physical fence/marker never reopens. Test an actual staged rollback and
   recovery, including old archive scope and held schedules. A rollback is not
   permission to restore ordinary plaintext writes.
5. Produce aggregate evidence of actual scope completion, bytes, latency,
   retention, browser/storage limits, and remaining excluded or unsupported
   cases. Obtain independent cryptographic/dependency review and explicit
   operator acceptance. Install compatible readers/guards before a controlled
   first opt-in production cohort; only then decide whether a wider rollout is
   justified. Never advertise old server-readable history as E2EE.

The read-only encrypted-history archive now accepts canonical HTTP or HTTPS
loopback origins in the existing local-only candidate. HTTPS documents cannot
downgrade their archive API to HTTP; configured origins must remain exact
through requests and step-up. A real disposable Fastify HTTPS status request
with an ephemeral loopback certificate passed, and the HTTP Origin was denied.
The broader browser enrollment/recovery, dependency and production/preview
gates remain unchanged. This is not a hosted archive or complete hosted E2EE
acceptance result.

No Vercel, production database or real provider configuration was changed by
the local tests or this document. Do not combine a merge, schema migration and
irreversible global enforcement into one unverified deployment.

## Repeatable SQL regression

A second disposable run on PostgreSQL **18.7** (in addition to 16.16)
passed the two regression tests, applying the first 40 checked-in migrations,
seeding synthetic metadata and applying all remaining candidate migration SQL.
The observed hosted database major/minor was 18.7; the local executable is not
the provider-specific database build or a copy of production data. This run
validates the aggregate SQL and migration statements, not hosted query behavior
or the production migration history checksums.

The opt-in PostgreSQL test starts a new loopback PostgreSQL cluster (ignores
`DATABASE_URL`), applies the first 40 real migrations, seeds only synthetic
records, then applies the remaining native migrations. It asserts the expected
counts, distinguishes missing schema from zero-row tables, verifies transaction
isolation and read-only state, checks that a deliberate synthetic DELETE is
rejected by PostgreSQL, and verifies that IDs/content do not appear in reports.
With dependencies and generated Prisma client present, an additional opt-in
executes the actual CLI through the local test database adapter and compares
its aggregate report to the same snapshot. No production or unrelated test
database is used.

```sh
# Use the same downloaded, checksum-pinned PG16 binaries/postgres.js setup
# as .github/workflows/native-mls-cutover.yml.
CI=true NODE_ENV=test RUN_NATIVE_MLS_PREFLIGHT_PG=1 RUN_NATIVE_MLS_PREFLIGHT_CLI=1 \
  NATIVE_MLS_PG_BIN_DIR=/absolute/path/to/pg/bin \
  NATIVE_MLS_PG_LIB_DIR=/absolute/path/to/pg/lib \
  NATIVE_MLS_POSTGRES_MODULE=/absolute/path/to/postgres/src/index.js \
  node --test scripts/native-mls-release-preflight.pg.test.mjs
```

Omit `RUN_NATIVE_MLS_PREFLIGHT_CLI` to test the same aggregate statements
through the already installed PostgreSQL fixture driver when the Prisma client
has not been generated. This regression is separate from the operator's actual
preflight and cannot authorize production changes.
