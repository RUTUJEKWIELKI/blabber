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

## Why the current local candidate cannot simply be switched on at Vercel

The current release boundary is enforced at multiple points:

- `apps/web/vite.config.ts` rejects a native-pilot-on hosted build and rejects
  executable native crypto in an OFF build.
- `apps/server/src/native-mls-device.ts` and the dependent pilot registration
  checks reject hosted production/preview environments. Exact origin and
  session/device proof checks are not convenience toggles.
- `apps/web/src/lib/e2ee/native-dm-config.ts` and the device/group runtime
  functions enforce the trusted loopback candidate origin. They reject a
  document already controlled by a service worker.
- `vercel.json` permits `wasm-unsafe-eval` for the scoped
  `/secure-messages` document, not the general `/home` or
  `/messages/:id` entry documents. A SPA history change does not acquire a
  different document CSP.
- `apps/web/src/main.tsx` stops registering the ordinary worker in the native
  pilot build. It does not remove a previously controlling `/sw.js`.

Changing only one of these restrictions will not make the application ready.
Do not globally add `unsafe-eval`, disable CSP, accept arbitrary origins,
trust a worker merely because its code currently excludes API paths, or
weaken the one-way plaintext fence to restore apparent availability.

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
