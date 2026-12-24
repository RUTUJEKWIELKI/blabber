# Ordinary private message cutover (experimental)

Based on #79. The managed cutover has its own gateway and homeserver state.
Both new frontend and API flags default off; neither production enablement
nor a security certification is implied by implementing the feature.

## Behavior

- In the explicitly enabled deployment, new private human DMs/groups (up to
  eight active members) open as logical Incommon threads with plaintext sending
  closed from creation. Existing legacy threads may request migration; all
  current eligible members must consent to the same exact epoch and enrolled
  identities. Until activation, existing threads with an open fence remain
  visibly ordinary; unavailable status does not cause a secure UI to silently
  reopen a composer.
- At activation, the broker creates a separate, sealed Matrix room with the
  exact database-derived members, no server-held decryption keys. It reads
  back the room's security state and closes its temporary session. In one
  PostgreSQL transaction the mapping becomes current, consent is verified,
  the legacy archive audience is fixed, and plaintext writes close irreversibly.
- Existing history remains server-readable, clearly labeled as old read-only
  history, not retroactively encrypted. Only still-active members of the
  original archive audience may read it; new participants cannot inherit it.
  Existing user-authorized erasure remains possible. Encrypted bodies/files
  are not copied back to the legacy message table.
- Membership changes and identity retirement invalidate the current generation
  under the same conversation lock. A new generation requires fresh unanimous
  consent and a fresh sealed room. Prior recipient copies cannot be recalled.
  Earlier encrypted generations are closed/hidden in this UI, not presented
  as a complete browseable archive. Current clients check the exact generation,
  roster and verified devices; the dedicated gateway admits mapped sends only.
- Legacy file upload requests must specify a writable conversation. Expiry is
  reserved under the cutover lock. Outstanding legacy uploads or unpublished
  scheduled messages delay activation. Operators must drain previously issued
  unbound upload URLs before staging activation. Time-capsule private audio
  remains a separate purpose, not an E2EE message.
- The gateway reserves each send durably before forwarding encrypted bytes and
  rechecks the mapping while holding the conversation lock. An uncertain
  network result quarantines the old generation, never silently retries.
  Explicit restart starts a new epoch without erasing the old marker; all
  current members consent again. A previously admitted ciphertext may arrive
  later; distributed systems cannot recall content already sent.

## Local verification, 2026-12-24

- Fresh PostgreSQL 16 migrated all **39 migrations**, static migration audit
  found no missing tables/columns/indexes/FKs. Six PostgreSQL fence suites
  passed, including real transaction/lock contention, immutable archive
  audience, pending upload/schedule guards, group cap and identity retirement.
- Combined Fastify/PostgreSQL cutover tests passed: consent, stale and
  nonmember checks, generation restart, old archive retention, late-member
  archive denial including list/preview/search, closed/unscoped upload
  refusal, legacy writes, scheduled/story paths and ambiguous bridge admission.
- Full web suite: **1,237/1,237** across 135 files on the candidate, plus
  final focused SDK status/lifecycle and UI regressions. API suite:
  **535 passed, 22 gated skips**, no failures; gated relevant PostgreSQL
  scenarios were run separately. TypeScript, i18n and build audits passed.
- Real native Synapse 1.167.1 and Caddy 2.11.9: broker create/read back exact
  sealed room metadata, individual temporary session logout, dedicated
  routing rules, rejection of plaintext and unsupported key/secret events.
- Actual production-mode web build with local Fastify, migrated disposable
  PostgreSQL, actual Synapse/Caddy and two independent Chromium profiles:
  registration and recovery keys, new canonical DM starts fenced, no old
  composer, explicit two consents, mapped room activation, mini-chat remains
  read-only, real Matrix SAS comparison and device checks, actual encrypted
  event through mapped bridge (no synthetic plaintext marker), independent
  recipient decryption; ordinary chat does not receive decrypted message
  content. The portable local fixture covers the same two-person scenario.
  Test accounts and temporary secrets were disposable, no production data.
- Dynamic roster/identity rotation was verified by real PostgreSQL and
  broker tests. The above browser result is a two-person mapped conversation,
  not a complete multi-user/multi-device browser rotation campaign.

## Deployment gates

Keep all E2EE flags off until the exact dedicated gateway, relay origins,
production document CSP/MIME, database backup/migration plan and isolation
have been independently reviewed and verified, including physical mobile
devices, Firefox/WebKit, real multi-device enrollment/removal and group
rotation, recovery races across trusted devices, interrupted provisioning
and backup, rollback and retest after dependency updates. Never route
cutover state through an unrestricted pilot/legacy gateway. Public content,
channels, bot messages, live chat/calls and unsupported legacy features are
not E2EE under this feature. No retroactive confidentiality claim or mass
deletion/migration of existing history. Independent cryptographic and privacy
review is still required.

See [deployment instructions](e2ee-self-host.md), [scope](e2ee-inbox-scope.md)
and [acceptance matrix](e2ee-release-matrix.md).
