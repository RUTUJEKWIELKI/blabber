# Mandatory native encryption for existing private conversations

## Scope and non-claims

The desired policy is: after an explicitly authorized release boundary, ordinary
private human DMs/groups cannot send any new plaintext message or attach new
plaintext media. Existing, previously visible ordinary messages remain a
**read-only, server-readable archive** in the same conversation. New encrypted
messages are possible only after independently verified devices join a genuine
MLS group and all selected leaves confirm the actual group state. This uses the
current Incommon backend/database and Wire CoreCrypto; it does not require
Synapse or another service.

This is a distinct policy, not unanimous historical cutover. It does not create
a fake `NativeMlsCutover` activation receipt, an MLS group, signed device
consent, a recovered key or a claim that setup is complete. A global policy
can close plaintext while all devices are offline; it cannot consent on their
behalf or make unsupported devices decrypt. In that case sending is locked.
Old messages, attachments, previews, logs and previously issued download URLs
are not retroactively made end-to-end encrypted.

The first supported class is ordinary private human `dm` or `group`,
`isPublic=false`, no Space association, no Project association, no bot/system
execution endpoint. Freeze this class regardless of currently eligible
cryptographic roster size, device availability, pending requests, block status,
or account suspension. Existing Matrix/historical native transports keep
their existing immutable selection; an open but conflicting Matrix candidate
is a blocked migration exception, never a new native group over it.

## Durable policy, boundary and database model

Make an additive, default-disabled migration. Do not execute activation in a
migration, startup, env flag alone, or a request by a conversation participant.
Maintain a separate singleton `NativeMlsExistingPolicy` row, id
`private-human-v1`, with monotonic state `disabled -> frozen -> complete`,
database-set `frozenAt`, `completedAt`, release policy version. The
existing birth-creation policy must already be enabled and guarded. The
global freeze is the policy's effective no-new-plaintext boundary; completion
means all eligible surviving rows have their physical fence/marker, not that
every participant has verified encryption. The existing loopback-only pilot
must persist independently of mutable env values. Production rollout is not
part of this change.

Use one separate immutable marker, e.g.:

* `NativeMlsExistingRequired { conversationId PK/FK, policyId, archiveClosedAt,
  requiredAt, legacyUploadDrainUntil? }`. Archive cutoff is the durable freeze
  timestamp; requiredAt is the DB timestamp of the per-thread transaction.
  A marker is valid only for the precise policy version and an eligible
  pre-existing ordinary conversation, not a birth-closed thread. All three
  markers (birth required, policy-required legacy, historic verified cutover)
  are mutually exclusive with each other and Matrix.
* `NativeMlsExistingArchiveAudience { conversationId, userId,
  entitlementAtFence ('active' | 'dm-request') }`, unique conversation/user,
  indexed user/conversation, FK to marker. Store member IDs, not copied message
  text/media. A normalized audience avoids the current cutover's 2–4 owner
  array limit. The group may be larger or there may be no accepted peer.
  Populate exact current previously entitled members while parent is locked.
  Existing DM request recipient was already a legacy reader; record only the
  actual pre-fence request recipient, do not silently promote them. Require
  current active membership before serving this new archive; after explicit
  acceptance the originally entitled request recipient may access the old
  archive. Group invitees, newcomers and former members are not added. Explain
  this conservative pending-request behavior.
* `NativeMlsCanceledSchedule { messageId PK, conversationId, senderId,
  policyId, canceledAt, reason }`, a tombstone referring to the original
  unsent legacy row. Do not copy its plaintext into a new message.
  For a future/due-unclaimed schedule preserve a sender-only canceled draft
  view with ordinary authentication/current policy checks; no historical
  recipient visibility, no notification, no automatic re-send or deletion.
  An explicit user re-send creates a new MLS application message. Keep
  immutable tombstones until conversation/message retention permits cleanup.

Use DB constraints/triggers and restricted policy/marker creation jobs, not
user-provided timestamps/owner lists. Audience inserts must occur in the same
verified marker-creation transaction, witnessed with database transaction ID
or another guarded initialization mechanism, and be validated against exact
eligible rows. No later inserts, modifications, marker deletion (except
entire authorized conversation deletion), timestamp alteration or conversion
to public/project/Space/Matrix/native-birth. Restrictive account erasure must
remain possible without recreating old recipient identities.

## Global freeze and batched conversion

The current physical `Conversation.plaintextWritesClosed` is monotonic. An
atomic global database gate is required *before* batches, otherwise old pods
can write into rows the migration worker has not reached. Deploy all
compatible readers, scheduler, attachment and archive code first; rehearse on
a disposable copy. Obtain separate authorization after a count-only preflight:
eligible conversations, existing protected/conflicting transports, schedules,
unexpired legacy PUT leases, current memberships too large or unsettled, and
unsupported classes. Do not consume private content or export IDs for planning.

1. In every relevant DB guard, before accepting an ordinary legacy write,
   retain the existing parent row lock and take a shared lock on the policy
   singleton even when disabled. Freeze the eligible old ordinary class when
   policy is frozen/complete. Cover INSERT, metadata INSERT/UPDATE including
   schedule publication, content/media/edited/forward/poll mutation, message
   side reactions/favorites, announcements/disappearing setting writes,
   presign lease issuance/extension, and all alternative writers (story DM
   reply, bots that call ordinary chat, background worker, raw SQL). Keep
   one-way deletion/erasure and legitimate FK cleanup allowed. Apply both
   source and destination parent checks to old server-side forwarding/reply
   metadata; never implicitly copy archived plaintext to another thread.
   Strengthen existing `incommon_require_legacy_writer`,
   `incommon_archive_message_guard`, reference/side-write and lease guards so
   they consult physical closure OR global migration fence, including the
   actual referenced message parent, not only declared conversation ID.
2. Serialize classification changes (type/public/Space, Project link/detach,
   private-chat birth) and membership-broadening mutations with parent row
   plus policy shared lock. After freeze, forbid converting a target into an
   excluded class or detaching an excluded class into a writable private one.
   Before its marker is committed, deny adding/promoting/accepting new
   members/invitees, new joins and audience-widening role changes. Allow
   restrictive removal/leave/block/account deletion and existing erasures;
   the eventual audience can shrink but cannot gain new readers. Existing
   requests may be accepted after the marker, still requiring fresh MLS
   consent. Enforce at SQL level for old binaries and reclassification races.
3. Activation transaction takes exclusive policy-row lock only, waits for
   in-flight shared guards, verifies prerequisite creation policy (do so
   before locking or fixed global order), then DB sets frozenAt and commits.
   Do not scan/lock conversation rows while holding exclusive policy lock:
   parent -> policy lock order for writers plus policy -> parent would
   deadlock. No app content write or presign may commit after the freeze
   boundary based on a pre-freeze snapshot. Read-committed and transaction
   retry are explicit. New ordinary private births use the already-gated
   birth policy; never produce a second legacy marker.
4. Batch by stable conversation ID, bounded rows/transaction (e.g. 25, tuned
   by measured locks), stable order, retry idempotently. Recheck exact class,
   competing existing markers, current membership, policy; parent row
   `FOR UPDATE SKIP LOCKED` then required owner/account locks
   `FOR NO KEY UPDATE SKIP LOCKED` as used by V3, deterministic ordering.
   Never wait for owner/message child locks while holding parent; retry on
   conflict. Old scheduler may hold message row before parent. If schedule
   tombstone needs a FK/key-share lock, explicitly skip contentious child row
   and roll back that thread, rather than forming parent/message deadlock.
   Read only existing message/meta rows; no content transformation.
5. Under the parent lock, persist exact archive audience and canceled pending
   schedule tombstones. Refuse publication of any schedule not actually
   claimed before freeze. Compute cutoff from immutable policy timestamp,
   not client timestamps or batch wall clock. Existing physical closure
   trigger currently rejects unsent schedules and live upload leases; modify
   its branch **only** for validated policy-required marker, with checked
   canceled tombstones for all unclaimed schedules and immutable recorded
   lease drain bound. A policy marker does not require any MLS activation
   proof. Then set actual plaintextWritesClosed=true in the same
   transaction; deferred DB invariants verify marker/fence/audience exactly.
   Old historic cutover and Matrix branches must not change.
6. Existing V1/V2/V3 pre-policy native candidates are retired by the physical
   fence (existing invalidation trigger already retires unrelated closure).
   Keep exact predecessor head/tombstones, never delete/reuse scope or
   transfer crypto state. A fresh V3 successor is required, with previous
   lineage verified. Previously finalized historic native cutover remains
   selected; never replace it. Existing Matrix or unrecognized closed
   conflict stays locked and needs an explicit compatibility migration.
   Exhausted 8-generation cap stays an honest unsupported state.
7. Completion is an audited CAS check: no surviving unmarked ordinary
   eligible legacy row capable of new messages, no conflicting policy marker,
   counts by unsupported reason, durable immutable fences. Global freeze
   remains enforced even on worker interruption, rollback of code, flag OFF
   or completion. Restarting workers resumes same marker/audience or skips
   already-done rows; never widen archive or send automatically.

**Reader gap:** old SQL readers before per-row physical closure may still
show a legacy due-by-timestamp schedule even though its actual publication
was blocked. Do not pretend DB write triggers are a read ACL. Route reads
only to upgraded readers (maintenance if old reader versions may survive)
during global freeze/batch conversion; temporarily show a distinct
`native-required-migrating` state with no composer or active badge,
archive hidden until its marker is committed. Old binaries after physical
closure understand neither policy marker nor archive relationship and must
deny, not infer legacy. If unable to guarantee upgraded reader routing,
do not activate global policy; use a controlled all-at-once maintenance
conversion or version-gated endpoint before release. Verify actual stale
worker/read behavior in tests, not just status booleans.

## Pending schedules and uploads

A schedule that was actually published before the global timestamp
(`scheduledAt <= fence` **and** `message_meta.publishedAt <= fence`) belongs
to archive. Immediate legacy rows can use createdAt cutoff, including historic
rows from before MessageMeta existed. A future, due-but-unclaimed or ambiguous
legacy schedule is not proven delivered. Preserve original unsent content as
sender-only canceled/held draft and a durable tombstone; exclude it from
archive even if its scheduled time later arrives. Old due-by-time API might
have already exposed an ambiguous schedule; no retroactive promise that it
was never viewed. Make counts and cancellation policy explicit before
irreversible release. Disable old worker claim writes and all push/realtime
notifications for canceled messages at dispatch time, including queued jobs;
use cutoff+current ACL recheck for legitimate old notifications. Do not
silently delete user drafts or publish old pending content. Older read filters
must use actual publishedAt, not merely due timestamp.

While freeze prevents new presigns or attaching new plaintext, an already
issued S3 PUT URL still works independent of database fence; it may already
be public or server-readable. Record existing `legacyChatUploadUntil` at
marker, do not shorten it, await expiry + verified provider/skew/in-flight
handling. Keep native attachment capability blocked until this drain is
satisfied. Old blobs cannot bind to a new native attachment; no receive,
forward or retry by old chat endpoints. Reference-check orphan cleanup,
never delete existing archived media referenced by legitimate objects. If
existing untracked URLs/old clients predate the lease scheme, separately
inventory actual signing-key lifetime/storage policy and wait/retire only
with explicit deployment authorization. Do not claim URL revocation merely
because a DB row changed. Existing downloadable historic media remains
server-readable; stored public URLs cannot be recalled.

## API and client integration

Current `nativeArchiveAccess`, `legacyHistoryWhere`,
`revalidateNativeArchiveRows`, `legacyArchiveVisible`, `summarize`,
`fetchMessageDto`, `requireMessage` in
`packages/api/src/routers/chat.ts` are concrete extension points. Add a
separate durable discriminator `native-required-legacy` even when setup is
pending/invalidated. Birth required has no archive; historic native cutover
has a verified activation set; Matrix remains independent. Effective global
freeze before marker must also be visible from list/detail, startDM,
search, gallery, favorites, notifications, delivery/read updates, forwarding,
invite joins and upload API. Use shared policy predicate instead of ad hoc
frontend assumptions. For policy markers, archive = original entitled
audience INTERSECT current active membership AND current unblocked,
non-suspended, non-deleted account ACL, unchanged expiration/deletion and
validated time/delivery boundary. Never return historical text/media URL,
preview, unread count, reply content or private metadata to newcomers,
removed users or blocked/deactivated accounts. All URL resolution and
serialization recheck current ACL at final response. No raw marker audience
array sent to clients. Scheduled draft endpoint owner-only separately, no
archive participant visibility. Read-only archive includes allowed erasure,
not edit/react/pin/forward/reply/schedule writes. New native timeline and
archive remain separate even on same canonical /messages/:id; former media
must not enter new ciphertext automatically.

V3 `apps/server/src/native-mls-dm-v3.ts`:
* Extend admission/transport status to distinguish `nativeRequiredLegacy`
  or a single strictly exclusive typed marker discriminator; existing
  `nativeRequired` = birth only. Return immutable archive cutoff and no
  historic activation votes/proofs for mandatory policy. No roster or
  device data to nonmember/unready caller beyond already-authorized
  eligibility. Always verify signed exact V3 PoP and current account/session,
  live roster, blocks/deactivation/revocation. Reject V1/V2 and competing
  Matrix/old cutover creation via SQL/route guards after policy marker. Existing
  V3 prior generations are valid lineage metadata only; fresh group.
* For policy-required marker (or global frozen gap) `approveCutover` never
  allowed. Do not invent a generation/receipt, bypass step-up or reuse old
  native group's active status. Implement 2–4 accepted current human owners
  / up to 8 independently verified selected devices only, exact new generation
  scope/receipt, independently pinned fingerprints, signed unanimous consent,
  maintained Wire MLS add/Welcome/actual leaf verification, actual exporter
  tag confirmation from every leaf before any ciphertext send/read. Pending
  invitations, oversized, blocked, unavailable account/group, unready device
  remain locked. No shared recovery keys or plaintext fallback.
* Preserve status caller exact immutable binding identity introduced in current
  V3 proof optimization; no redundant standalone PoP for established device,
  no cached authorization or relaxed device revocation. Signed read/commit/send
  and final current roster verification unchanged. Use native media ACL and
  authenticated encrypted file descriptor only, never upload old plaintext to
  native relay. V3 local limits (512 events, 500 retained cached messages,
  8 generations, 8 histories per owner, max 4 owners) remain explicit
  unsupported capacity until scalable storage/lifecycle is validated.

Web `native-thread-transport.ts`, ordinary `chat-api.ts`, canonical
transport wrapper and `native-group.ts` / local `CutoverLedger`:
* Add third policy-specific immutable closure observation, not overloaded
  historic `nativeCutover` and not interpreted as birth-only marker.
  Persist exact marker policy/cutoff and distinguish prior observed open
  legacy state may transition once to policy-required legacy; unlike
  birth-required, this transition is intentionally permitted. Once observed,
  never lose/change marker or cutoff, revert to open, or switch mode;
  storage rollback/equivocation quarantines. Require caller's expected
  transport at every initial/final parsed status. Existing historic/birth
  local records continue to function independently.
* Sticky local canonical-thread state across refresh tabs, old route and
  feature flag OFF: no ordinary composer, file picker, plaintext call to
  legacy route or switch from required state. Do not claim encryption from
  policy or lock icon. Separate 'Encryption required — setup pending',
  'Verified encrypted conversation' ONLY with actual local state verified,
  'Old messages — not end-to-end encrypted' archive section. Pending and
  unsupported roster states clear and actionable, not a broken empty thread.
  Addressed group invitations and DM request acceptance still required;
  no hidden auto-join or message on accepting. Archived history stays
  visible to only original still-authorized audience after migration
  completes. On mobile keep one setup CTA and separate collapsed archive;
  no automatic device enrollment, pin comparison, recovery or send.
* Existing encrypted history backup remains local optional saved-text
  archive, not MLS key/ratchet restoration. Old separate candidate local
  encrypted history is not copied into successor; user can explicitly save
  verified history before rekey if still available. Keep all26 locale copy,
  translated status hints/capacity limitations, no Matrix terminology for
  native or false encryption claim in notifications/search/landing.

## Unsupported transports and honest coverage

Existing private Project/Space-linked groups, private channels/subscribers,
bot DMs, live room text and official system messages have different ACL,
server-processing and topology. Current V3 explicitly rejects Space/Project,
private channels, unsettled membership, >4 accepted owners. Do not silently
remove members, split a group or change its visibility to force a fit.
Classify each transport visibly; report exact counts of human private locked,
ready and unsupported separately from excluded service/public transports.
Private Project/Space/channel need their own authoritative accepted roster,
roles/invitation/revocation tests and measured device/capacity lifecycle;
bots/apps need explicit authenticated service-device participant and a
clear notice that their endpoint can read delivered content. Server-side
moderation/system message processing cannot be sold as human-only E2EE.
For unsupported private classes, offer an independently reviewed migration
or strict sending-disabled mode; if the user's actual promise is **every**
private message without exception, block unsupported classes until those
protocols exist instead of leaving them silently writable and claiming
full E2EE. Public posts/channel broadcasts are not private E2EE. Metadata
(conversation name/artwork, membership, times, envelope sizes and
routing) remains readable by backend and must be documented. Existing
group metadata announcement should be read-only historical server-readable
metadata, or explicitly retired; no new plaintext announcement.
No broad production freeze without separately accepting service interruption.

## Verification and release gates

1. Disposable real PostgreSQL migrations default OFF: existing old ordinary
   messages, schedules, invites, Matrix/native/historic/birth unchanged. Dry
   run counts match fixtures. Direct SQL cannot manufacture markers or
   audience, reopen fence, mutate cutoff, add later archive member,
   reclassify, link to competing transport or reset monotonic policy.
2. Two real PG connections with barrier-controlled race for every legacy
   mutation before/after freeze (ordinary send/edit/media/metadata, old
   scheduler publication, presign, forward, reply, polls, announcement,
   reaction/favorite, story DM, stale binary raw insert/update), including
   child/owner lock conflict and policy flip. Prior shared transactions
   either commit before frozenAt or are rejected; no post-freeze new content.
   New birth during policy switch remains birth-closed. Batch crash/repeat
   exact idempotent marker; failed marker transaction never broadens audience.
   Attempt membership acceptance/reclassification during frozen gap;
   reject widening and allow removal/deactivation/account erasure.
3. Pre-fence actually published immediate and scheduled canaries remain
   server-readable only to archive audience intersect live ACL. Future,
   due-unclaimed, blocked queued schedules never become recipient-visible or
   push notifications; exact sender-only canceled draft; URL presign expiry
   handled, native upload encrypted only. Test list/detail/search/gallery/
   reply/favorite/unread/push/attachment/direct route ACL, stale cached
   route, removal/rejoin original member vs newcomer, blocked/deactivated
   account, old app reader version and feature flags OFF. No leaked archive
   preview during partial migration or unauthorized URL issuance.
4. Real Chromium persistent independent browser contexts + actual Better
   Auth/Fastify/Postgres, current Wire SDK, optional local object storage
   fixture: create pre-policy DM + group with verified legacy text/files,
   realistic old schedules and pending invite; freeze/convert existing IDs,
   old archive visibly labeled, no ordinary composer even in unsupported/
   offline/reloaded mobile. Explicitly enroll/compare every selected leaf,
   real consent, Welcome, exporter confirmation, encrypt/decrypt text and
   file through scoped relay, no plaintext canary in new ordinary Message,
   meta, V3 envelope or opaque upload; new user cannot decrypt old/new
   generation before approval; retire prior candidate generation, changed
   roster fresh generation, old keys fail new ciphertext; archive remains
   unchanged, no historic activation receipt forged. Client proof budget,
   stable outbox and bounded history regressions maintained. Include
   unsupported oversized and private Project/Space/bot paths truthful.
5. Exact OFF build emits no Wire worker/wasm; existing closed markers always
   deny ordinary writer even flags OFF. Test schema migration, versioned
   reader deployment, object-store retention/orphan cleanup, recovery
   semantics, load/capacity including current 8-chat+4-owner caps and
   actual physical Safari/Firefox/Android/iOS. Independent protocol, supply
   chain/license, privacy and operational review. Production policy stays
   disabled by default, activation separate and explicit after backup,
   measured rollout and disposition of unsupported private classes.
   Server can still deny/reorder delivery or malicious frontend can steal
   local keys; genuine MLS cannot prove service availability or protect
   compromised clients. No claim '100% all E2EE' before these release gates.

## Implementation order without disturbing current candidate

A. Add default-off policy schema/guards and count-only preflight, local
   activation + batched migration with restartable tombstones. Real PG
   adversarial tests first; no live Neon migration.
B. Central effective transport/ACL and read-only archive/canceled draft
   APIs, upload/worker safeguards, status/UI all26 and sticky mode.
C. V3 policy status/roster gate, local monotonic transport ledger and real
   existing-message browser acceptance; no additional service.
D. Capacity/unsupported transport work and deployment gates separately.
   Current birth-required candidate is independent; do not modify it while
   its browser fixture is running.
