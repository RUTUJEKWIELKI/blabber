# Native ordinary-chat activation contract (local V3)

**Test/development only. Not a production release.** This is the explicitly irreversible native transport activation step, separate from creating and verifying an experimental V3 MLS group. It reuses the ordinary conversation's existing `plaintextWritesClosed` database fence, not a second application-only switch. Existing historical server-readable content is never reclassified as encrypted. The [cutover plan](native-mls-cutover-plan.md) lists the remaining release gates.

## Gate and operation

`E2EE_NATIVE_MLS_CUTOVER_PILOT=true` and browser `VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT=true`, in addition to the complete local-only V3 prerequisites. Production and hosted preview are denied. A disabled cutover flag prevents new activation; it never reopens an already closed ordinary thread. The immutable native marker remains visible to authorized ordinary thread APIs independent of feature flags. If V3 itself is unavailable, the closed thread is unavailable/read-only, never an ordinary plaintext composer.

Use the existing V3 cookie session and exact signed operation challenge/execute endpoints. Each selected leaf must independently sign a separate `approveCutover` action after the user deliberately approves closure and completes fresh account step-up. This is not group setup consent, MLS readiness, or an account-wide flag. Exact payload (canonical `JSON.stringify`) is:

```json
{
  "generation": 1,
  "groupId": "icmls_...",
  "rosterHash": "...",
  "epoch": 1,
  "groupStateTag": "...",
  "receipt": "00000000-0000-4000-8000-000000000000",
  "expectedPlaintextWritesClosed": false,
  "intent": "close-legacy-plaintext"
}
```

The scope, receipt and tag values above are illustrative, not usable credentials. Use the existing exact `incommon:native-mls-operation:v3` signed challenge transcript, binding action, origin, owner, challenge, device, conversation, expiration and payload digest with the enrolled P-256 binding key. The server independently re-verifies retained signatures against exact immutable selected public keys and canonical transcripts. The client must compare full peer fingerprints, verify actual authenticated MLS roster and group state, compute its own exporter-derived equality tag and verify every retained signed consent/readiness/activation decision. The relay never receives the exporter secret or plaintext; server approval counts alone are not cryptographic authority.

Pending activation proof is valid only for the precise current generation/scope, selected leaf, exact authenticated session ID (an internal database identifier, not a bearer credential) and at most five minutes or its authoritative session expiry. Every selected leaf's session is rechecked and locked before closure. A successful signed operation from a changed session invalidates that leaf's prior pending intent; logout/expiration also removes it from the valid set. A prior receipt cannot be silently extended or replaced: fresh explicit intent with a new UUID is required after expiry/session change. Valid same-receipt same-session exact retries are read-only acknowledgments. After the first group closes, only an exact retained activation receipt/payload for that still-current first group may ACK again; no new mutation or new step-up is needed just to acknowledge a finalized prior decision. A superseded or invalidated group cannot replay an old acknowledgment.

## Status and errors

V3 status retains its group fields and includes:

- `plaintextWritesClosed`: authoritative existing ordinary fence.
- `nativeCutover`: `null` or immutable first closure `{generation,groupId,rosterHash,archiveClosedAt}`. Later successor heads do not modify it.
- `cutoverAvailable`: true only if the new activation gate is enabled, current selected group is active/ready, ordinary writes are open, and no known pending legacy operation or competing Matrix configuration exists.
- `cutoverBlocked`: `null`, `pending_legacy_writes`, or `competing_transport`.
- `activationApprovedDeviceIds`, `activationApprovals` with exact selected-leaf signed `{deviceId,action,payload,transcript,signature}`. Before closure only currently live unexpired decisions count; the finalized immutable set remains accessible to the first live selected group. No pending session identifiers or old roster history are exposed to unselected leaves or a successor.

Bounded error codes: `cutover_disabled` (403), `step_up_required` (403), `cutover_approval_expired` (409; explicit fresh receipt required), `pending_legacy_writes`/`competing_transport` (409), `retry_required` (409 sustained owner lock contention after bounded internal admission retries; proof not consumed; another user action is required), existing `not_found`/`invalidated`/`invalid_state` for unauthorized, mismatched or former scope. No automatic closure, key reset or plaintext fallback on any error. Native owner admission takes a non-key update lock and refuses a contended owner without waiting; harmless foreign-key key-share locks remain compatible. The native V1/V2/V3 and media routes internally retry only a known admission-only `retry_required` in a fresh transaction (40/80/160/320 ms, 600 ms total backoff): the prior transaction rolled back before proof consumption, and the same exact already-authorized HTTP request is revalidated against live session, scope and policy. There is no new approval, proof, receipt, external request or rate-limit debit; post-PUT/GET retries authorize the same object and never repeat the storage transfer. Actual policy change, stale scope, expiration, cancellation, unknown failures or sustained contention fail closed; an unpublished upload may be retired without creating a message.

## Atomic closure and later lifecycle

Migration `20261225000000_native_mls_cutover_candidate` introduces immutable `NativeMlsCutover` with first group scope, actual archive close timestamp, immutable distinct cutoff account audience and exact selected device/activation receipt IDs; `NativeMlsCutoverApproval` pending/final signed decisions and separate one-use receipt tombstones. An authenticated active native group must cover every current eligible private human member and have independently signed consistent MLS-state readiness from every selected leaf. The last valid activation decision creates the marker and sets `conversation.plaintextWritesClosed=true` in one transaction under the ordinary conversation parent lock plus existing owner/device/session/generation locks. Database guards require the exact live approval set and reject dangling markers or a competing Matrix config. Required user locks fail closed without waiting on inverse ordinary invitation/privacy lock order. Existing Matrix, bot, live, empty-conversation and ordinary archive-write protections remain in place. Scheduled-but-unpublished messages (including due ones), open legacy upload leases, unsupported conversations and any Matrix configuration block native activation.

The ordinary fence never reopens, including on rollback to an older binary, disabling flags, membership change, device revocation, block or account change. Only the valid initial native activation avoids invalidating its still-current group; later changes conservatively retire the group. A closed native thread may explicitly create a fresh verified V3 successor from eligible ordinary members and enrolled devices; old encrypted events/attachments remain isolated and previous approval proofs are never reused. Old v1/v2 and Matrix cannot allocate/send a competing transport. New group members do not inherit the original plaintext archive audience or old MLS history. Archive reads require both immutable original cutoff account membership and current ordinary eligibility, with cutoff timestamps; ordinary write APIs and SQL guards reject post-closure plaintext mutation.

## Real-time hint boundary

After a successful actual committed V3 mutation, publish only a generic `native-mls-hint` event to the eligible account IDs in the transaction's current locked roster. The bus adds a random event ID. No conversation ID, generation, sequence, sender, payload, plaintext, file metadata or credentials in the hint. Existing SSE sessions may survive revocation; clients use the generic bounded hint to refetch under current authenticated scope and independently verify/decrypt. Exact acknowledgment retries and rollbacks publish nothing. Publish failures do not undo committed data; bounded polling remains available. No plaintext push notification, search indexing or server-side content preview of native messages.

## Current local assurance

The dedicated real PostgreSQL + Fastify hostile cutover test verifies separate leaf approvals, stale sessions and explicit reapproval, held user-lock contention without consuming proof, pending upload/scheduled-write rejection, ordinary writer queued before closure versus later rejected writer, immutable marker/receipt/Matrix downgrade rejection, original archive access and fresh closed successor, and generic postcommit-only hint delivery. Dedicated real-PG media checks cover a held benign foreign-key key-share lock, temporary owner contention after a PUT and GET (one transfer each), and sustained contention that retires the opaque object without publishing an envelope. A fresh migration/repeat/schema comparison and legacy Matrix/ordinary group regressions are separate acceptance checks. Real normal-Messages browser acceptance and the wider production release audit remain distinct; do not infer production safety from control-plane synthetic opaque bytes alone.
