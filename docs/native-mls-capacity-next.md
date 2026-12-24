# Native MLS capacity: next independent release gate

**Current limit is an Incommon application limit, not a measured Wire limit.**
The existing-policy candidate must remain unchanged while its browser
acceptance runs. No capacity flag, production migration or browser run was
performed in this investigation. Expand only in a subsequent local-only stage.

## 1. Evidence from the pinned implementation

* `@wireapp/core-crypto@12.0.0`, installed
  `dist/corecrypto.d.ts`, exposes actual SDK
  `addClientsToConversation`, `removeClientsFromConversation`,
  `updateKeyingMaterial`, `commitPendingProposals`,
  `decryptMessage`, `processWelcomeMessage`,
  `conversationEpoch`, `getClientIds`, `getDeviceIdentities` and
  `exportSecretKey`. Commit bundles have a commit, optional Welcome,
  GroupInfo and optional encryptedMessage. The SDK distinguishes application
  messages, commits and proposals; commit results include authenticated
  WireIdentity, isActive and possibly buffered messages. Its documented
  transaction/own-commit merge semantics must be honored. No published
  maximum supported browser group size was established by this inspection.
* Current app V3 intentionally seals one exact roster at epoch 1 and
  replaces the generation on membership change. Actual prior mounted
  acceptance used 3 owners/4 leaves. The older isolated
  `experiments/native-mls-delivery/browser/smoke.mjs` includes a genuine
  remove/consumeCommit test using the maintained library; that fixture's
  simpler authorization is not the application dynamic-group protocol.
* [MLS RFC 9420](https://www.rfc-editor.org/rfc/rfc9420.html) specifies the
  ratchet tree, per-recipient encrypted group secrets in a Welcome and
  epoch-bound exporter. [MLS Architecture RFC 9750](https://www.rfc-editor.org/rfc/rfc9750.html)
  describes one-use KeyPackage distribution and delivery/application
  policy. These support the architecture, not an Incommon throughput,
  capacity or security assertion.

### Current concrete ceilings

| Layer | Enforced today |
|---|---|
| Server V3 | accepted human owners 2–4 (DM exactly 2), 1–2 selected leaves/owner, total 2–8, up to 8 enrolled candidate devices/owner |
| Browser | selected max 8; directory max 4 owners, 32 peer records; exact SDK roster check hardcoded max 7 peers |
| SQL V3 | ownerCount 2–4, leafCount 2–8, unique group/receipt/leaf keys, fixed epoch 0/1, seq 0–512, generations 1–8 |
| Historical cutover | archive audience 2–4, activation leaves 2–8, all signed proof; independent of mandatory-policy archive |
| Quota | 8 native V3 histories per owner, 8 generation allocations per history, 512 events/generation (incl initial commit), local retained cache 500, initial local window 50 |
| Opaque wire | each KeyPackage/commit/Welcome/application max 65,536 decoded bytes or 87,382 canonical Base64URL chars; execute payload max 177,000 chars, request body 185,000 bytes; SQL column checks mirror blob limit |
| Media | one opaque object/message, max 3 MiB; owner and room 64 objects/64 MiB, pending 8, lifetime 512; upload/download ACL independent |
| Proof | V3 IP720 and owner220 per minute, 8 outstanding device challenges, 2-minute challenge TTL; current 15-second foreground poll is scoped status/read/final status (~6 HTTP requests, not independent device check/complete) |

**Synthetic byte bound (ran Node locally, no SDK/browser/DB):** a maximal
65,536-byte zero-filled *opaque placeholder* encodes to 87,382 Base64URL
characters. Serialization with real field names, 255-char owner and
conversation IDs, 32-byte digests and 64-byte signature gives maximal
two-blob commit inner 174,963 bytes, outer execute body 175,821 bytes.
Headroom under present inner/outer caps: 2,037 and 9,179 bytes. Max-size
claim response for 7 packages = 612,696 bytes; 15 = 1,312,904 bytes.
A sampled 16-envelope read JSON shape with a maximum-sized initial Welcome
= 1,487,682 bytes before optional attachment references (allow additional
bounded metadata). One run of 100 warmed local JSON.parse samples on these synthetic
claim responses: 8 leaves p50/p95 0.112/0.241 ms, 16 leaves
0.264/0.482 ms. These are size/math and single-process JSON parse
measurements, **not real MLS Welcome sizes, browser runtime, network or
production performance**. Run actual SDK fixture below before changing
wire limits. A server retaining 512 maximal envelopes plus one Welcome
could store about 44.83 MB of encoded blob columns per generation before
indexes/metadata; 8 generations about 358.6 MB, 8 such histories about
2.87 GB associated with an owner (group ciphertext is shared, not stored
again for every member). This worst case is why numerical history caps
cannot simply be multiplied. At 16 foreground leaves the present poll
cadence implies up to ~384 proof requests/min for the group, before setup,
retries or sends; shared fixture IP720 and owner budgets are finite,
and every operation currently locks all current owner rows.

## 2. First practical follow-up: 8 owners / 16 leaves, sealed V3 only

Add separate default-OFF local capacity policy for **new generations**
(e.g. `E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT` and matching web flag plus
durable DB admission/tier). Existing small generations remain readable
with their original scope and capacity; old clients cannot create or
silently downgrade larger ones. Keep fixed epoch=1, existing 8 generation/
history and 512 event quotas, existing 2 devices per selected owner and
up to 8 actual enrolled candidates per owner, no new protocol or split
room. Only already-migrated mandatory private human groups initially:
historical voluntary cutover limits stay unchanged unless separately
migrated/tested; no bypass of birth/ordinary membership guards. Existing
groups larger than supported keep their old server-readable archive and
all current members, with sending locked, never force removal or split.

Exact touchpoints:

1. `packages/db/prisma/schema/native-mls-v3.prisma` and additive
   migration following `20261224220000_native_mls_group_candidate`:
   immutable per-generation capacity tier/maximums, default 4/8 for
   existing rows. Replace/explicitly name ownerCount and leafCount CHECKs
   with tier-bounded 4/8 or 8/16. Preserve unique actual leaves, no
   duplicate keys, 1–2 leaves per owner, exact head/previous/receipt and
   membership equality checks in `incommon_guard_native_v3_head`/member
   guards. DB policy validates larger generation admission; never
   update existing roster/tier to enlarge a group. Verify migration
   against actual pg_constraint names. Add conditional active admission
   cap for *new* members in
   `incommon_guard_existing_new_members` (current 4 limit), not a
   restriction on existing oversized members/role/removal; preserve
   birth and historical cutover guards unless explicit separate gate.
2. `apps/server/src/native-mls-dm-v3.ts`: derive per-generation/tier
   maximums from trusted policy, require exact accepted roster (DM=2,
   group≤8 for enabled eligible mode), exact all-device count, sorted
   selected IDs≤16, directory max 8 owners/8 candidates each (up to 56
   peer candidates for other 7 owners), package/approval list strict
   bounds 15/32 and current signature, expiry, one-use and actual
   owner/device checks. Signed request and roster hash remain exact;
   include tier/protocol selection in signed creation intent if changed.
   Preserve legacy policy predecessor binding and no historical close
   vote for mandatory threads. Existing small-generation request
   transcripts remain valid under their original version/tier. Keep
   capability/status consistent with DB gate and physical plaintext
   fence. Do not accept client-chosen cap. Make `cutoverAvailable`
   explicitly false for larger candidate if historic-cutover guard is
   not extended.
3. `apps/web/src/lib/e2ee/native-group.ts`,
   `native-group-generation.ts`, `native-dm-device.mjs`:
   introduce hard safe max16 leaves, validated server tier and exact
   per-generation cap, selected array≤16, eligibleMembers≤8,
   peerDevices≤56/64 absolute bound, package/approved/consent arrays
   ≤15/16/32. Update hardcoded `assertRoster(peers.length <= 7)` only
   with explicit scope-bound limit; verify every actual MLS client
   credential/thumbprint, no relaxed pinning, and unanimous signed
   exporter confirmation for all selected leaves. Existing local ledger
   lineage, exact bound policy request, journals and Web Lock persist.
   Show actual verified status, not merely bigger directory or 16
   approvals without local SDK validation.
4. `native-required-thread.tsx`, `native-group-panel.tsx`,
   `packages/api/src/routers/chat.ts` (invite active+reserved cap),
   `packages/api/src/lib/group-invitations.ts`: derive same authoritative
   invitation/active cap; retain all historic members and archive ACL.
   Existing 5–8 owner policy-converted group becomes eligible only with
   flag/tier. UI groups by account, visible all selected leaves/consent
   counts, explicit independent fingerprint field per device, compact
   scroll/paged directory, no auto-selection except local device. i18n
   26 locales including capacity difference; older builds fail closed.
5. Keep actual 64 KiB opaque cap until measured SDK artifacts. At larger
   roster aggregate Welcome has per-added-member secrets and ratchet-tree
   material; it may grow, and Wire API does not expose a documented cap.
   Fixture first measures real commit and serialized Welcome; if either
   exceeds caps, stop rather than truncate/reassemble a cryptographic
   object or auto-enable all groups. If truly necessary separately design
   bounded opaque commit/Welcome attachment storage with signed digest,
   exact current scope/recipient ACL, atomic reference to ordered commit,
   per-object/room/account byte quotas and no plaintext; do not broaden
   generic Fastify bodyLimit or all SQL envelope sizes. Retain one-use
   KeyPackage TTL; generate after all consent, no stale package reuse.

### Real verification plan, not completed

Run a disposable PostgreSQL16 + real Fastify/Better Auth + same pinned Wire
WASM local browser fixture with 8 synthetic accounts and 2 independently
enrolled device contexts each. Keep no existing accounts or external
requests. Start with 2,4,8 then 16 selected leaves; sequentially enroll
and compare genuine local device fingerprints across isolated contexts
(the test runner simulates an independent channel, not server-derived
approval), prepare actual real packages, exact all consent, one aggregate
Welcome and verify actual group ID/cipher suite/leaf count/identity +
exporter tag on **every** independent leaf. Record actual package sizes,
commit+Welcome sizes, serialized response bytes, OPFS/IDB storage, heap,
SDK initialization/add/join/verify durations, per-operation p50/p95 at
known fixture load, DB locks/retry codes/429 and proof-endpoint counts.
Use foreground batches and genuine rate budgets, no disabling checks;
local fixture can keep accounts offline until their action. Include
8 owners with original old archive converted by mandatory policy,
5-owner initial existing group, 8-owner group, 9 owners/17 leaves
rejected, omit any one leaf/owner, duplicate key, stale/invalid package,
wrong independent pin, delayed package, swapped signed roster, lost
ACK/reload, two coordinator attempts, removal and replacement device,
old pre-policy/old-generation ciphertext inaccessible, new text and
encrypted file genuine roundtrip. Test all 16 text directions with
at least one recipient offline/catchup, desktop and physical browser
mobile constraints. OFF build no Wire executable artifact, policy fence
still permanent. No '16 supported' claim until the above actual run
passes independently.

## 3. Dynamic membership and long-lived keys: separate protocol stage

Do not change existing V3 epoch0/1 check to unlimited or let an old roster
keep sending during removal. Use a new versioned epoch model/API (or
independently reviewed extension) with immutable group generation
separate from MLS epoch and globally monotonically ordered events.
Maintain epoch/head rows, exact selected immutable epoch rosters, signed
membership transition intent and receipt keyed old epoch/group/current
roster + intended next roster + explicit add/remove/update sets + precise
current ordinary ACL changes. SDK actual maintained remove/add/update
operations create commits; no homegrown ratchet, custom Welcome parser,
shared private key or server external-sender removal key. For combined
remove/add, require tested SDK supported atomic/ordered commit semantics;
if two commits needed, keep sending paused through both.

On authorized membership/device change atomically fence application writes
in old epoch. Removed leaf need not approve its own removal (survivors and
new leaves independently verify intended membership); never allow removed
leaf to obtain new application or Welcome. Only approved next members
receive exact transition artifacts; only intended new members obtain Welcome.
Survivors process actual authenticated SDK Commit; check WireIdentity of
committer against pinned record, actual next epoch and exact resulting
SDK leaf identities; handle committer's own pending-commit merge via
documented SDK semantics. No application content from SDK buffered
messages before all verification; reject/quarantine unexpected buffered
data unless fully authenticated in correct ready epoch. New device
processes actual matching Welcome. Every selected surviving/new leaf
signs exact epoch-specific confirmation derived from actual SDK MLS
exporter (scope binds prev/next roster, epoch, commit digest), then
activate next epoch and resume application sends. Do not use
`e2eiConversationState` (Basic credential says NotEnabled and result
excludes pending membership) or mere local epoch number as identity proof.

Commit callback may occur before local SDK transaction persistence. Persist
intent and stable exact commit/Welcome/receipt in durable local journal
before network; explicitly test actual SDK pending state and own commit
merge/reload. Server CAS accepts one exact old→new epoch transition, exact
retry no extra commit. Any ambiguous local crash or invalid/competing
commit quarantines, no retry with re-encryption/old ratchets. Recovery
may require a fresh sealed group. Keep V3 path fail-closed after V4
selection, no automatic fallback. Test remove while concurrent send,
removed old keys and newly-added keys against both old/new ciphertext,
offline peers, reordered/out-of-epoch events, group forks, replay and
step-up/revocation. Maintain no-history-sharing in Wire; never give
new members prior epoch content merely because they currently belong.

## 4. Scale history separately from roster and epochs

Current ordered relay index `(conversationId,generation,seq)` already
supports forward 16-event pages. Keep exact cursor (all events consumed
in order even if UI shows only last 50), own-delivery receipt, actual
cryptographic scope, no gap skipping. Add a response **byte** budget
and explicit `hasMore` in addition to count; always fit one legitimate
bounded event, never hide a missing next seq. Authenticated scope read
per page, bounded foreground catchup with cooldown/backoff, coalesced
opaque hints; status/ACL checked fresh before UI display. Optimize repeated
immutable proof verification only after measuring and caching exact
already-verified signed bytes/pinned key/epoch, never cache authority or
skip current account/session/member/revocation checks.

Versioned IndexedDB storage:
* journal metadata cursor/phase/head/nonextractable cache key, exact
  unobserved outbox receipts; encrypted timeline rows keyed protocol,
  owner/device/conversation/generation/roster/epoch/seq. Atomic IDB
  transaction of proven received record + cursor + phase; compound index
  `beforeSeq` local 50-row views, exact attachment lookup, encrypted
  retention and explicit bounded export. No repeatedly structured-clone
  all cached ciphertext on each append. Existing records validate and
  migrate atomically under same device lock. Existing receipt and
  authenticated cache AAD preserved; new cache version can bind ordered
  sequence after server ACK without storing plaintext. OPFS crypto state
  remains outside IDB transaction; ambiguous preparing state permanently
  quarantines instead of decrypting a consumed event again.
* Add durable server ciphertext byte/row quotas and storage tier, signed
  per-leaf persisted-consumption acknowledgments (monotone cursor within
  exact scope, bounded by delivered head). GC only an explicitly
  authorized retained prefix not needed for current selected leaves and
  required Welcome/commit sync; signed ack is evidence of that device's
  claimed consumption, never proof of its authority to drop others'
  history. Separate immutable receipt/digest/seq tombstones from
  ciphertext retention to preserve exact lost-ACK replay and never reuse
  order. Record retained-through watermark and return a clear authenticated
  history-unavailable gap rather than advancing stale cursor; if a device
  missed expired messages/commits it may need fresh generation, no old
  history reconstruction. New/removed epoch participants have strict
  join-boundary/current ACL on each read and targeted Welcome.
* Current 8 histories per owner is lifetime-like because it counts distinct
  member rows; fix only with explicit active/retained byte/count budgets,
  tombstones and retention design. Current 8 generation/512 message cap
  prevents normal use eventually; increasing caps must follow measured
  indexed pg query/lock tests and retention/cleanup, not just integer
  change. Media quotas remain independent; one encrypted object may be
  downloaded by all leaves, storage is shared but egress scales.
* Real disposable 1,000+ sequential messages and mixed files, offline
  catchup across pages, storage-full, interrupted cache migration, lost
  ACK/replay, old receipt after retention, intentional missing/out-of-order
  event, removal mid-read, account/session revocation and no plaintext
  fallback. Measure actual DB bytes, retained cache size/write
  amplification, per-page time/memory and throughput, not unsubstantiated
  'milliseconds' guarantee.

Independent protocol/security, corresponding-source/license, supported
browser/device recovery, operational retention and deploy rollback review
remain required. Existing private groups above tested capacity and
Project/Space/bot/service/call transports must have truthful unsupported
or explicitly locked states until their own actual protocol/ACL and scale
tests pass. This plan does not authorize or certify production E2EE.
