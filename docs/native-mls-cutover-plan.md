# Native MLS ordinary-chat cutover: remaining release gate

**Local acceptance and release gates, not an enabled production feature.** The V3 candidate supports verified private fixed rosters, fresh generations and an explicitly gated ordinary-chat cutover (described below). Production ordinary `/messages` and old history remain server-readable. This is intentionally not equivalent to production-wide E2EE.

## Requirements for a safe cutover

- Never reinterpret or silently encrypt historical server-readable records. Old history remains explicitly labeled and readable only to accounts authorized at the cutover and still allowed by current conversation policy. Newly admitted members/devices do not automatically receive old encrypted history.
- Use the existing monotonic `conversation.plaintextWritesClosed` fence, not a second application-only switch. Existing SQL trigger `incommon_close_legacy_writes` and archive guards protect ordinary writes; native activation requires an additive reviewed predicate and must not weaken Matrix, bots, channels or live routes. A distinct immutable native cutover marker must unambiguously distinguish native from Matrix: current group generation and roster hash, immutable first cutoff membership, closed timestamp, and exact signed activation approvals.
- Do not interpret existing plaintext-separated MLS consent as agreement to close ordinary messaging. Every selected device must supply a new explicit signed activation decision binding conversation, current head/group/roster, expected state, and closure intent; no automatic consent, no unilateral operator closure. The selected exact roster must represent all active eligible human members. Require an authenticated active verified native group with unanimous signed exporter-state readiness. Bind all activation decisions to the current immutable generation; any membership, key, policy or session change before commit invalidates the transition.
- Closure is one atomic transaction under the ordinary conversation parent lock and current authoritative roster/session/device locks. Reject scheduled plaintext sends, outstanding legacy upload windows and incompatible pending operations. Insert marker, commit immutable archive boundary, and set `plaintextWritesClosed=true` only if all gates still hold. Old v1/v2 and Matrix transport must not allocate a competing route after native closure. The database, not just the current application version, must reject new ordinary plaintext writes, attempts to reopen, stale generation operations and old binary downgrade.
- Native group verification/admission must accept an ordinary closed conversation only if the immutable native marker authorizes that exact native transition and current group state. Marking closure must not accidentally invalidate the active group through generic lifecycle triggers; all unrelated membership/profile/device/security changes still invalidate it. If group becomes invalidated, the ordinary fence stays closed and clients show a read-only/unavailable state until a newly verified native generation activates. Never use an ordinary composer as a fallback.
- Update normal Messages routing and list state, no separate hidden feature for closed native threads. A closed native thread opens the native composer and clearly separated permitted legacy archive, with native group identity, verification and reset controls. No fake delivery/read receipts, no plaintext push previews, no server link embeds, indexing or moderation access to encrypted message text. Notifications/realtime carry authenticated, bounded metadata/hints only; retrieve and decrypt exact-group events client-side with independent verification. Unsupported message formats and clients must be unavailable rather than downgrade.
- Public channels, publicly indexed content, bots and live media are different access models. Do not promise private end-to-end encryption for explicitly public broadcasts or server-operated bot features. Define supported modes and preserve truthful disclosures.

## Minimum acceptance before production

Run the complete browser path on the real normal Messages entry point (desktop/mobile, two accounts and a three-account group with multiple devices). Explicit activation and visible disclosure; old history remains authorized separately; newly encrypted body/file cannot be found in ordinary SQL, request bodies, logs, push previews or public cache. Simulate a concurrent ordinary write at activation, a scheduled-send/upload window, a lost activation acknowledgement, old binaries, a removed member, lost device, wrong/missing fingerprint, offline member, stale sessions and browser reload. The closed fence never reopens. Verify native attachment route + group removal, archive export/import and no live-key recovery confusion, ordinary feature compatibility, supported browser matrix, throughput and bounded retention. Review the maintained Wire and age dependencies, provenance and downstream license requirements; perform independent cryptographic/security review and deployment rehearsal. All production flags remain off until this evidence and an explicit authorized rollout.

## Local cutover candidate implementation

Migration `20261225000000_native_mls_cutover_candidate` introduces immutable
`native_mls_cutover` (initial generation, group, roster, archive audience/time,
selected device and receipt arrays), independent signed activation approvals,
and one-way receipt tombstones. It preserves the pre-existing Matrix,
ordinary archive, bot and live fences. Local activation requires both
`E2EE_NATIVE_MLS_CUTOVER_PILOT=true` and
`VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT=true`, in addition to the complete local V3
prerequisites. All remain disabled by default and prohibited on hosted
production/preview. This is a staged opt-in, not retroactive encryption of
ordinary threads or automatic activation for every account.

Each selected leaf explicitly approves `close-legacy-plaintext` with the exact
current generation, group, roster, epoch, verified exporter-state tag, expected
open plaintext state and a unique receipt. A fresh step-up is required for a
new approval, which expires after at most five minutes or its session expiry.
An expired receipt cannot be renewed, and reapproval requires an explicit new
receipt. Under the ordinary conversation parent lock, the server rechecks the
roster, every approval's live session, and pending ordinary upload/schedule
conditions. The marker and monotonic fence are committed atomically. Ordinary
writes racing with closure either finish before it or fail afterwards. The
first cutoff audience remains immutable while the native group can restart
with a fresh verified roster. No Matrix allocation or old native write path
can replace the closed native transport, and disabling a flag never reopens
normal sending.

The canonical `/messages/:id` thread derives its transport from the server
marker, retains a non-secret account/thread-scoped local high-water mark to
reject stale downgrade responses, and unmounts ordinary composer/write hooks
when the native fence is observed. A stale, contradictory or unsupported
transport is unavailable, rather than falling back to plain text. The
read-only old archive has separate cache state and checks cutoff membership,
current access, and cutoff timestamps. A new member does not gain access to
the old archive or retired encrypted group. See
[native release boundary](native-mls-release-boundary.md) for limitations.

The local cutover ledger records the exact intent receipt, group scope and
verified state tag before the first approval request. A manual Refresh may
retry only that same unexpired intent; automatic polling never submits an
activation, and completing password step-up never signs a new approval.
Account-level SSE hints contain only a random event ID and a fixed event type,
not the conversation ID, participant, ciphertext or application payload.
They may wake an already open native panel, which then performs its own
signed, current authorized status/read operation. A foreground polling
fallback uses a minimum 15-second cooldown and backoff, visibility and online
checks. It is not a guaranteed realtime latency target; production delivery
and proof budgets must still be measured and tuned.
