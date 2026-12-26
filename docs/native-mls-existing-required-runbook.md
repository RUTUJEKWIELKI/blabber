# Existing private conversation conversion: local rehearsal and rollout gates

This runbook describes a proposed operational boundary for the local mandatory
existing-chat candidate. It is not approval to activate a production database.
The ordinary service and its existing database/storage remain the transport;
there is no new hosting service. Old plaintext is preserved as an explicitly
server-readable archive. Only newly sent, independently verified MLS events
are end-to-end encrypted.

## Count-only preflight before an operator freeze

Use a disposable copy or approved count-only review, not a content export.
Record the count of eligible ordinary private human DMs/groups, conversations
already assigned a native or Matrix transport, incomplete/competing selections,
active member counts beyond the supported MLS roster, pending invitations and
message requests, ineligible accounts, future and due-but-unclaimed scheduled
messages, and outstanding legacy upload windows. Record excluded Space/project
threads, bot/service-owned inboxes, channels and public threads separately.
Do not treat an unsupported or unready chat as encrypted, even if its ordinary
writer will be closed. An existing physical fence or authenticated native marker
must never be reopened or replaced by another transport.

The local candidate deliberately bounds MLS to 4 distinct active human owners
and up to 8 independently verified leaves, 512 events per generation, and 8
fresh generations. Oversize or unready conversations may be frozen to prevent
plaintext during the mechanism test, but require supported authentic roster
and capacity before production general availability. Public broadcast content
and server-operated integrations require distinct models. Existing private
Space/project threads need a separately verified ACL and membership lifecycle;
server-operated bot messaging needs bot-owned endpoint keys and explicit
capability semantics before the relay can honestly call it E2EE.

## Freeze and conversion invariants

1. Rehearse all migrations and application rollback on an isolated database.
   Deploy compatible marker-aware readers, archive filtering, scheduler and
   attachment guards before any real freeze. Old clients can submit rejected
   plaintext requests before learning the new transport. A database fence
   controls persistence, not the behavior of historical software versions.
2. The durable birth policy must be enabled before the separate existing-chat
   freeze. The freeze transition serializes against ordinary writers on the
   policy singleton. It does not enroll devices or manufacture consent. Once
   the policy is frozen, eligible ordinary writes must be denied even for a
   row whose physical conversion marker has not yet been created. The UI shows
   an unavailable/migrating native-required state rather than a legacy editor.
3. Run bounded/idempotent conversion against eligible parent rows. Each marker
   records the immutable cutoff and original archive audience; current ACL
   still governs every read. No new audience membership becomes entitled to
   old plaintext, and no pending unclaimed schedule is presented as sent.
   A pending scheduled message remains a sender-only held/canceled draft with
   explicit disclosure. It must not be automatically resent. The existing
   legacy upload drain bound records previously issued leases; new plaintext
   uploads/associations are denied. A pre-existing signed object URL cannot be
   magically recalled: account for expiry, authorized cleanup and previously
   disclosed bytes.
4. A converted conversation opens the native setup in normal Messages. Every
   selected leaf must independently authenticate actual MLS state, compare
   fingerprints and approve the fresh roster. The global operator policy
   cannot substitute for device consent. Once ready, send only newly encrypted
   text/files, with allowed account-level hints and scoped verified reads.
   Never re-import an old legacy message or scheduled draft into the ratchet
   automatically. Keep the archive visually separate and read-only.
5. Completion is measured by no eligible surviving unmarked ordinary private
   rows, not by a claim that all devices are ready. Retry contended batches
   without changing the freeze time, old archive audience, or immutable
   markers. Report count-only blocked exceptions; require an explicit plan for
   existing conflicting Matrix transport and unsupported rosters. A failed
   conversion leaves sending unavailable, not secretly open. Historical
   server-readable rows remain historical and are subject to retention and
   account erasure rules.

## Production release requirements (not yet satisfied)

- Independent cryptographic implementation, dependency/provenance/license and
  hosted web-origin review, including CSP, service workers and authentic
  multi-device trust; actual private storage provider policy and revocation.
- Real physical mobile/desktop browser tests, offline catch-up, realistic
  traffic and bounded long-history scaling/retention, recovery key UX with
  truthful limits, no plaintext previews, diagnostic strings or push/log leaks.
- A migration plan vetted for legacy schedules/leases, existing oversized and
  unsupported chats, maintenance or compatible-reader deployment before the
  freeze, count-only preflight, and explicit operator approval. Do not silently
  delete or send old pending user content. Rollback never reopens a fenced
  ordinary writer: use compatible/native unavailable state while resolving the
  issue. Turning off a UI flag does not undo a durable policy.

See [design and hostile acceptance plan](native-mls-existing-required-plan.md)
and [native release boundary](native-mls-release-boundary.md).

A guarded disposable rehearsal driver is available at
`scripts/native-mls-existing-rehearsal.mjs`. It defaults to count-only; explicit
`--apply` requires the existing synthetic birth policy and dedicated loopback CI
transport. It takes at most 25 candidates per batch, at most 100 batches / three
passes, emits counts only, and reports incomplete conversion without reopening
ordinary writing. It refuses non-loopback hosts and ordinary application runtime.
It is not a production migration or operator authorization mechanism.

In the isolated PostgreSQL 16.16 rehearsal, all 51 migrations applied, repeat
had no pending migrations, and the Prisma schema comparison was empty. Driver
`--count` left the policy disabled with one eligible synthetic DM. Explicit
`--apply` converted that DM in one batch, recorded two original audience
members and one held schedule, and completed the policy. A second apply was
idempotent (zero candidates, zero additional markers). Both original message
rows were preserved; only the published one qualified for recipient archive,
and a new raw ordinary insert was rejected. This is a local count/transition
proof, not a production throughput or universal roster-capacity result.

The full local canonical browser fixture also passed on the same fresh database
through an actual app restart with all native flags OFF: converted and still
pending threads remained unavailable for ordinary writing, authorized archive
and sender-only held drafts remained read-only, no native endpoint was called,
and the excluded public channel remained ordinary. The ON phase verified the
explicit existing-user policy introduction, no automatic key creation, actual
MLS text and files, byte-exact download, member removal, fresh group, mobile
reload and no native plaintext/telemetry canary in the fixture transport/logs.
This does not make an excluded chat, oversized roster or unsupported device
ready for end-to-end encryption.
