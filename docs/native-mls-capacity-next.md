# Native MLS group capacity: local candidate and remaining gates

**Status: implemented for a bounded, local test configuration, not deployed or independently audited.** The application uses the existing `@wireapp/core-crypto@12.0.0` integration. These are Incommon admission limits, not a measured limit of MLS or the SDK. No change here encrypts old plaintext, grants a new member access to old history or turns on production messaging.

## 1. Which groups qualify?

| Conversation | Owners / selected devices | Result |
|---|---|---|
| Eligible private DM | 2 owners, 1–2 devices each | Existing `base8` behavior. |
| Eligible group, ordinary-size | 2–4 owners, 1–2 devices each (8 total maximum) | Existing `base8` signed request; no tier field on the wire. |
| Ordinary, private, **previously converted** mandatory group with the physical plaintext fence | 5–8 active owners, 1–2 devices each (16 total maximum) | Can select `wide16` on a **new** generation only when all gates below are enabled. |
| Converted group with 9+ active owners | Unsupported | Keep membership and the legacy archive's access rules. Sending stays locked; do not silently remove people, split the group or use plaintext. |
| Native-required **at birth**, historical voluntary cutover, public channel, Space/Project-linked chat, Matrix chat | **Not eligible for the wider tier** | The wider limits cannot admit these conversations or change their separate policies. |

“Owner” here means the account associated with a selected device, not the group administrator role. Directory enrollment and selection are different: at most 8 enrolled candidates per owner, but only 1–2 selected leaves per owner. The signed request must represent every eligible active account. Adding a person is not consent to an encrypted generation.

### Independent opt-ins and compatibility

* **Server:** `E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT=true` in addition to the `DEVICE`, `DM`, `DM_RESTART`, `GROUP`, `REQUIRED` and `EXISTING_POLICY` native MLS pilots. `NODE_ENV` must be `test` or `development`; hosted Vercel production/preview is denied. The exact configured and allowed `E2EE_NATIVE_MLS_WEB_ORIGIN` must be an admitted localhost/127.0.0.1 origin. Matrix conversation cutover cannot also be selected. See `nativeMlsWide16PilotEnabled` in [`native-mls-dm-v3.ts`](../apps/server/src/native-mls-dm-v3.ts) for the executable gate.
* **Database:** the [additive migration](../packages/db/prisma/migrations/20261225030000_native_mls_group_capacity_tier/migration.sql) makes existing generations `base8`, and creates the singleton `native_mls_v3_capacity_policy(id='wide16', enabled=false)`. Applying it does **not** freeze/convert chats, enable this policy, or enable any environment flag. The locked server reads this policy and verifies the physical conversion marker and current conversation eligibility. DB triggers independently bound new admissions and generation creation.
* **Browser:** `VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT=true` plus the web DM, restart, group, mandatory and existing-policy pilot flags, on an admitted local origin. A build flag is not an entitlement. The authenticated status operation advertises `wide16Available:true` for an eligible group only; once selected, a wider generation exposes `capacityTier:"wide16"`. A normal authenticated conversation response may provide a display-only `nativeWide16Available:true` hint. A browser same-origin GET may omit `Origin`; an explicit `Sec-Fetch-Site: same-origin` allows this read-only hint for an authenticated accepted member but never authorizes an invite, acceptance or other write. Foreign, missing-both and ambiguous headers do not get this exception.
* **Protocol:** the wider creation request explicitly signs `capacityTier:"wide16"` along with the exact selected device IDs, receipt, predecessor and `nativeRequiredLegacyPolicy`. Base-size requests omit the tier. Existing checks still require all selected device consents, valid bound packages and unanimous confirmation of the exact group state before delivery. Neither updating a flag nor a larger selection can enlarge an old generation. With an incompatible build or a gate disabled there is no fallback to legacy sending. A retained 9+ roster is not published as usable.
* **Membership:** privacy and invitation acceptance still apply. In eligible converted groups, pending invitations reserve seats, and ordinary moderator removals and device revocations invalidate the selected generation. Survivors explicitly reestablish a fresh generation; there is no in-place MLS rekey in this candidate. After real removals reduce the roster to four accounts, the survivors can establish a new `base8` generation even if the wide gate is off. Losing access now cannot erase copies a device already received.

## 2. Evidence and limits

| Check | What it establishes | What it does not establish |
|---|---|---|
| Clean PostgreSQL 16.16 + Prisma | 52 migrations applied; second deploy had none pending; schema diff found no differences. | Safe application to a production database of unknown size/traffic or readiness for cutover. |
| [`native-mls-capacity.pg.test.ts`](../apps/server/src/native-mls-capacity.pg.test.ts) on PostgreSQL 16.16 and Fastify | Explicit invitation/acceptance from five to eight members; denied ninth owner, 17th leaf, unsigned tier or missing final confirmation; generations at 8 owners/16 devices, 8/15 after revocation, then 4 owners/base8 after ordinary removals. Each independently activates and exchanges opaque application bytes both ways. Revoked/removed devices lose relay access and late joiners do not gain archive access. | This **control-plane** test signs operations using per-device keys but uses opaque fixture bytes. It does not show real MLS encryption/decryption or prove cryptographic strength. |
| [`native-mls-dm-v3.test.ts`](../apps/server/src/native-mls-dm-v3.test.ts), server and API TypeScript | All six local gate/read-hint tests passed, including denial with a missing flag or hosted production/preview. Server and API type checks passed. | Independent security review or support on real phones. |
| [`native-mls-wide-browser.mjs`](../apps/server/test/native-mls-wide-browser.mjs), [`native-mls-cutover.yml`](../.github/workflows/native-mls-cutover.yml) | In a separate local Chromium run, eight signed-in accounts enrolled 16 distinct browser devices; all 16 decrypted messages sent in both directions through canonical Messages. This is the Wire text round-trip, not the opaque SQL fixture. See the run for any additional assertions. | Merely adding the fixture or a green unrelated workflow is not evidence that the wide-browser test ran, nor is a single environment a production load test. |

**Unchanged ceilings:** sealed V3 epoch 0/1; eight generation allocations per history, eight histories per owner, 512 events/generation (including the initial commit), 16 events per relay read, 500 retained local entries. Historical voluntary cutover stays 2–4 owners, up to 8 activation leaves. Each opaque wire artifact is capped at 65,536 decoded bytes. One encrypted attachment per application message remains optional, with its own 3 MiB size cap, private store, signed authorization and quotas. Overflow fails closed rather than truncating the object. Per-owner and per-IP rate limits, fresh-origin/session/roster checks and outstanding challenge limits remain in force.

**Do not extrapolate performance:** 15 *maximum-sized* packages alone can exceed 1 MiB encoded. Simultaneous foreground polling, full-group proof validation and initial synchronization on slow devices still need capacity measurements. Capture real Welcome/package sizes, client memory, lock waits, end-to-end send/catch-up latency and failure rates under realistic network/storage conditions. Do not remove admission or device checks to obtain a better benchmark. A real production deployment additionally needs supported-target/browser tests, a rollout and rollback procedure that preserves plaintext fences, storage and recovery review, corresponding-source/license review and independent security review.

The sections below describe **future protocol and operational work**, not features unlocked by `wide16`.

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

Additional history/recovery release criteria (local journal work is tracked separately in [scalable history](native-mls-scalable-history.md)):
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
