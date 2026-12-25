# Existing private conversations: mandatory native policy candidate

This is a **local development/test candidate, not an enabled production
feature**. It uses Incommon's current API, PostgreSQL, private object storage
and the maintained browser MLS implementation. There is no new message relay
host. A product policy can close ordinary writers without opening or trusting
any user device. It cannot retroactively make plaintext messages confidential.

## Policy and per-thread selection

Migration 51 adds four tables, initially with the existing-private policy
disabled:

- `native_mls_existing_policy`: singleton `private-human-v1`, one-way
  `disabled -> frozen -> complete` with database-set frozen/completed times.
- `native_mls_existing_required`: separate immutable per-conversation
  archive marker, policy cutoff, physical closure time, recorded legacy
  upload drain and exact highest previous native-generation scope.
- `native_mls_existing_archive_audience`: normalized cutoff audience,
  including active members and an original legacy DM request recipient.
- `native_mls_canceled_schedule`: immutable original-message pointers for
  unpublished future/due legacy schedules; no copied plaintext or fabricated
  publication receipt.

The migration, server startup, and feature flags do not enable policy. The
local operator/rehearsal gate is E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT=true
with existing local birth/V3 prerequisites, exact loopback origin, and no
hosted or ambiguous Matrix creation configuration. The durable #50 birth
policy must already be enabled. Only an independently authorized **disposable
local fixture** performs the explicit database transition:

    UPDATE "native_mls_existing_policy"
    SET state = 'frozen'
    WHERE id = 'private-human-v1';

The policy is irreversible within that database. Completion is an audited
stored transition that refuses surviving eligible open ordinary rows. It is
not a claim that every participant can decrypt.

The freeze encompasses existing open ordinary private human DM/group rows,
including empty, pending-request, oversized or unavailable-device groups.
It excludes public/channel, actual Space/project, separate server bot/live
content, and independently selected pre-existing closed native/Matrix
transports. Open competing Matrix configuration is frozen but conversion
blocked until explicit compatible resolution; no silent key or transport
deletion. Old experimental native generations are invalidated at physical
closure and retain exact lineage. Neither historic native cutover nor
birth-required marker is repurposed as this policy evidence.

## Global writer fence and bounded conversion

Every relevant mutating admission serializes the locked conversation parent
with shared durable birth/existing policy rows, including when disabled.
The explicit activation takes the exclusive policy row, never locks a
conversation parent, and sets one database timestamp. A write admitted and
committed before activation remains legacy history; a queued or stale
ordinary writer rechecks the authoritative locked policy and fails closed.
Effective closure applies before a physical per-thread marker exists.

Database guards cover ordinary message insertion/edit/move, actual source
reply/forward references, metadata and publication receipts, reactions and
favorites, old upload leases, message-like announcement/timer settings,
old native v1/v2/v3 and Matrix operations, and cross-transport
reclassification/identity changes. One-way erasure and legitimate parent/user
cascade remain allowed. The gap cannot add, approve or promote new members or
invites to broaden the old archive audience; restrictive leave/removal can
shrink it. A just-inserted marker is still considered migrating for membership
admission until its transaction commits. Newly eligible orphaning of an
excluded resource is rejected until a compatible explicit transition; there is
no hidden conversion or fallback.

The trusted SQL conversion function

    SELECT incommon_convert_native_existing_required(conversation_id);

is scoped to a single ID and returns converted, already, skipped, or blocked.
It is an operator/worker function, not an ordinary user endpoint. Parent and
owner locks are bounded/nonwaiting; a contended pending-schedule message key
causes the thread to be retried later, without a partial marker. The database
derives exact cutoff, current conservative audience subset, prior native
head, and pending schedule tombstones. Under the same transaction it records
the marker and sets the permanent physical plaintext fence. Deferred
invariants recheck exact audience and held schedules, and reject a marker
without its fence. Conversion is idempotent; no restart, failure, completion
or code rollback lowers the global effective fence.

Original audience may shrink between global freeze and conversion due to
restrictive removals/account erasure, never grow. Current active ordinary
membership, current unblocked/live account ACL, and original cutoff audience
are all required to serve old content. An originally entitled pending DM
recipient must actually accept before viewing the archive; newly invited
group users or late participants cannot gain it. The audience snapshot
contains scalar non-reused authentication IDs, not account records or message
content; live ACL prevents an absent or removed identity reading. A privileged
DB owner manually recreating deleted authentication IDs is not covered by the
old-binary/direct-DML threat model. Before real rollout, review restrictive
user-FK erasure/tombstone retention (including possible ID reuse), without
allowing a removed archive entitlement to be reinstated.

## Old history, schedules and upload drain

Previously visible legacy messages remain a separate **read-only,
server-readable archive**, never labeled retroactively end-to-end encrypted.
Eligible scheduled history requires actual committed publication metadata at
or before the cutoff, not just a due timestamp. Future/due-unpublished rows
remain preserved under sender-only canceled-draft access, with immutable
tombstones. No publication after freeze, fabricated delivery receipt,
automatic resend or silent deletion. They are excluded from peer archive,
search, gallery, previews and worker cleanup. Resending is a new explicit
client-side encrypted message only once group verification is ready.
Legitimate user-directed erasure or account/thread deletion still removes
corresponding material. Older due-by-timestamp readers could already have
shown legacy content; do not claim recall.

The old upload lease is recorded without shortening. Existing presigned PUT
URLs cannot be revoked merely by changing PostgreSQL rows. Ordinary new
writes/attachment bindings remain denied and native media authorization is
blocked until the authoritative recorded drain timestamp has elapsed.
Independently verify provider URL lifetime, skew, in-flight operations and
reference-checked cleanup; never delete already referenced archive objects.
A stale old binary may sign an upload before updating a lease or skip the
update when an existing lease covers it. Production rollout must drain old
reader/presign/worker ingress **before** irreversible global freeze, not merely
install DB write guards. Old downloads, caches and externally issued URLs
cannot be made confidential retrospectively.

## Canonical Messages and V3 contract

Ordinary transport discriminator `native-policy-required` is stable across
effective freeze and physical conversion; `nativePolicyConverted` indicates
whether its verified database marker exists. Before conversion the existing
ordinary row may physically be open but effective plaintextWritesClosed is
true. No ordinary composer, file picker, plaintext fallback or legacy
archive projection until the marker and authorized audience are present.
A disabled frontend/backend flag does not reopen it.

Existing birth nativeRequired and historic nativeCutover remain separate.
After marker, V3 status contains:

- nativeRequiredLegacy=true
- nativeRequiredLegacyArchive: policyId, archiveClosedAt, requiredAt,
  legacyUploadDrainUntil or null, and exact predecessor scope or null
- legacyUploadDrainPending: authoritative database-time Boolean
- plaintextWritesClosed=true, nativeCutover=null, no historic activation
  proofs and no approveCutover availability

Before marker a currently authorized ordinary member cannot obtain native
operations (native_policy_pending); an outsider remains unauthorized.
After marker the next signed V3 request **must** include the exact
nativeRequiredLegacyPolicy {policyId, archiveClosedAt} tuple; it is forbidden
on ordinary/birth/historical V3 requests. A valid pre-policy signed request,
receipt or old-generation content is not transferable into this transport.
An existing invalidated generation is lineage only. Every selected leaf
independently compares exact peer fingerprints, consents, verifies actual MLS
credential/roster state and confirms matching exporter-state readiness.
Product-level writer closure is not a substitute for any of those checks.

Only a fresh ready active generation delivers new ciphertext. Existing
2–4 owner/up to eight leaf, generation/history/media and retention pilot
bounds remain; oversized groups still have their full permitted old archive
and unavailable encrypted composer until actual roster/capacity is supported,
never forced member removal. Pending requests, unavailable users, missing
keys, stale/revoked devices and lost readiness similarly remain locked.
Group name, artwork, membership, routing, ciphertext size and timestamps
remain service-visible metadata. No extra server and no claim of Signal
compatibility.

## Local verification and outstanding release gates

Fresh PostgreSQL 16 rehearsal applied all 51 migrations, repeated with no
pending migrations and exact generated-schema comparison. Static audit:
188 models, 51 migrations, no missing columns, indexes or foreign keys.
Both optional mandatory native env flags are empty enums (undefined is safely
off); actual Varlock runtime validation with both unset and server TypeScript
passed. The final expanded hostile real Fastify/PostgreSQL test passed on
all 51 migrations: freeze commit/rollback lock ordering and stale snapshots,
old writers/body/side/reference/lease guards, physical converter idempotence
and parent/owner/child lock contention without partial state, forged marker
and audience rejection, raw same-transaction post-marker membership
broadening rejected with complete conversion rollback, sender-only canceled
schedules and held-meta
preservation, stale proof/epoch/receipt denial, authoritative recorded file
drain and fresh V3 successor. Real normal-Messages browser acceptance is
separate from these opaque transport fixtures.

This stage cannot replace an independent security audit, actual provider and
supported-browser verification, reliable rollout/read-ingress controls,
reviewed retention/recovery and realistic capacity, licensing or production
authorization. See [native release boundary](native-mls-release-boundary.md).
