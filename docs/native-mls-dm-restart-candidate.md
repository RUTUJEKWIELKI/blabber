# Native MLS private DM restart candidate (v2)

**Development/CI, loopback only. No production migration or flag activation.** This additive candidate restarts a paired encrypted text conversation with a fresh MLS group and the same two accounts (one selected device per account). It can replace an invalidated, pending, quarantined or active candidate after deliberate fresh user intent. It is not a switch for ordinary `/messages`, an MLS state-recovery feature, multi-device groups, attachment delivery, or a claim that all Incommon messages are encrypted. The server still handles only opaque transport bytes; the maintained browser MLS implementation and independently verified credentials establish actual message authenticity/confidentiality. Old plaintext and Matrix routes remain unchanged.

## Required deployment gates

Use the existing pinned native device origin and cookie session with cache disabled. In addition to `E2EE_NATIVE_MLS_DEVICE_PILOT=true` and `E2EE_NATIVE_MLS_DM_PILOT=true`, require `E2EE_NATIVE_MLS_DM_RESTART_PILOT=true`, exact allowed `http(s)://localhost` or `127.0.0.1` origin, `NODE_ENV=test/development`, and no Vercel production/preview environment. Browser has a separate local candidate flag. Additive migration `20261224200000_native_mls_dm_restart_candidate` depends on the earlier nonproduction device/DM migrations and the independent `20261224190000_native_mls_dm_lock_compatibility` repair. It extends lifecycle triggers on existing normal tables; review deadlocks/overhead and retention before any later deployment. No ordinary plaintext write fence is changed. Turning flags off or rolling back to a binary unaware of v2 does not reopen a v1 native conversation after v2 allocation: v1 route checks the head, SQL also rejects a new v1 group for any v2-allocated conversation.

## HTTP and verification

Use `POST /api/secure-messages/mls/conversation-v2/{challenge,execute}` with the same outer selectors and exact-payload digest/short-lived challenge flow as [v1](native-mls-dm-candidate.md), but sign the **versioned** transcript:

```
["incommon:native-mls-operation:v2", action, origin, expectedOwnerId,
 challengeId, deviceId, conversationId, expiresAt, payloadDigest]
```

The `payload` is a canonical JSON string (`JSON.stringify` exact); its digest is SHA-256, canonical unpadded base64url. Signature is raw P-256 ECDSA/SHA-256 (64-byte P1363), not a bearer token. No extra fields, duplicate JSON keys or noncanonical proof payloads. Scope below means `{generation,groupId,rosterHash}`. Generation is a bounded integer, not MLS epoch or event sequence. Every operation requires a current active account, live session, origin, current unrevoked device binding, accepted private human-to-human DM and current privacy/relationship policy. Challenge is consumed atomically with a successful operation; fresh exact proof needed on retry. Candidate scope and readiness checks are not proof that the claimed MLS signing key is trustworthy. Clients compare full peer fingerprints independently every new group, validate actual authenticated MLS credentials/roster/epoch, and verify both retained consent/confirmation signatures before sending/rendering content.

| Action | Exact payload / result |
| --- | --- |
| `status` | `{}`. Returns selected current v2 live state, scope, coordinator, epoch, roster, peer candidates, signed approvals/readiness IDs, `hasPackage`, `transitionReceipt`, `requestApproval`, plus `restartFrom` (latest allocated scope including v1 or terminal v2), and `previous` (latest v2 predecessor scope or null). Unselected/terminal/v1-only records hide active roster/proofs/receipt; only eligible current DM accounts see scope-only head tuples and candidate peer devices. |
| `request` | `{peerDeviceId,receipt,previous}` where `previous` is exact latest `restartFrom` or null if none, and `receipt` a new UUID. Must be signed by current enrolled device plus fresh account step-up from authoritative session `createdAt` or existing step-up grant. Exact current-head receipt retry by same actor, same canonical bytes and live scope returns existing allocation without a new transition. Stale previous, reused receipt for altered/progressed request, terminalized/superseded head retry denied. |
| `consent` | Scope. Both devices sign renewed consent for exact new roster and independently verified credentials, including same-pair restart. Returns status. |
| `publishPackage` | `{...scope,bytes,signature}`; selected peer only after both consents; signed actual group-scoped one-use package; exact stored claimed publication may ACK after valid commit even if expired; no new publication/claim/expiry renewal. Returns `{published:true}`. |
| `claimPackage` | Scope; pending coordinator only and unexpired exact live package; same claim retry returns the same `{bytes,signature}`. |
| `commit` | `{...scope,receipt,bytes,welcome}`; one pending coordinator initial commit using claimed package; durable ordered event seq1, epoch1, quarantined; no application content before both confirmations. Returns `{seq:1}`. Only peer sees its Welcome. |
| `confirm` | `{...scope,epoch:1}`; both durable signed confirmations only after client authenticates exact actual group/MLS identities; activation occurs after both. Returns status. |
| `send` | `{...scope,receipt,bytes}`; both consents + confirmations and active exact head. Exact current scoped receipt retry ACKs once, mutated or former-generation receipt denied. Returns `{seq}`. |
| `read` | `{...scope,after}`; ordered opaque page up to 16 events, only exact current selected pair and scoped eligibility; quarantined delivery permits initialization, not application. Returns `{events:[{seq,kind,receipt,deviceId,bytes,welcome}]}`, coordinator's Welcome null. No old-generation ciphertext is fetched by this route. |

`requestApproval` (selected live only, otherwise null) retains `{deviceId,action:"request",payload,transcript,signature}`; clients verify exact coordinator proof, receipt/peer/predecessor. `peerDevices` includes eligible current peer candidates, not a global credentials directory. The roster digest is SHA-256 of exact JSON:

```
["incommon:native-mls-dm-roster:v2", conversationId, generation, groupId,
 previous === null ? null : [previous.generation, previous.groupId, previous.rosterHash],
 coordinatorDeviceId, rosterSortedByOwnerId.map(r => [r.origin, r.expectedOwnerId,
 r.accountUuid, r.deviceId, r.bindingPublicKey, r.mlsPublicKey])]
```

The peer signs package bytes using the binding key with transcript:

```
["incommon:native-mls-dm-keypackage:v2", device.origin, device.expectedOwnerId,
 device.accountUuid, device.deviceId, device.bindingPublicKey, device.mlsPublicKey,
 conversationId, groupId, generation, rosterHash, bytes]
```

## Lifecycle and isolation

A conversation parent lock serializes allocation, v1/v2 admission, ordinary membership and successor changes. Current user/device/session and generation locks plus lifecycle triggers fence retirement. The v2 high-water head advances exactly one, never decreases; a fresh group random ID and predecessor tuple are immutable. If v1 existed, it must be invalidated in the same transaction, and v2 generation starts at 2; otherwise start at 1. A v1 predecessor captured by this migration/trigger survives physical selected-device deletion. V1 state deleted before this migration cannot be reconstructed, so local previously observed scope watermarks must refuse unexpected history discontinuity. A deferred constraint rejects orphan generation allocations; v1 insert is blocked by SQL after v2 exists. Package digest and group-ID tombstones are globally unique across both versions and survive candidate-row deletion; these are bounded test-only controls, with production retention/abuse review required.

Every explicit successor request immediately permanently invalidates the previous generation before fresh allocation. A participant can intentionally suspend its old native encrypted transport; that does not authorize the new roster. New state `pending` → `quarantined` → `active`, or irreversible `invalidated`. The proposal expires after 30 minutes if not active, never automatically restarts. A current account may select its replacement device and a current peer candidate only through an explicit successor request; each selected device independently approves the new credentials (no old private device keys restored). Device revoke/deletion, block, account/role/participant/transport/privacy changes or pending invitation invalidate existing candidate generations. This prevents newly admitted traffic after the invalidation commits, not recall of previously downloaded ciphertext or recipient copies. Each current-generation send/commit receipt, approval, ordered event and package remains confined to that exact group. Registry and DB ordering do not cryptographically certify the supplied opaque bytes. Clients must independently verify actual MLS and persist observed predecessor/head identities, reject rollback/skipped/surprising transitions, avoid cache/draft reuse across generations and quarantine ambiguous OPFS/journal operations. No automated downgrade.

Pilot limits: at most 8 allocated generations per conversation, up to 8 new v2 conversations per account in its candidate history, 512 events/generation (including initial commit), 64 KiB opaque bytes per event/package, up to 8 outstanding short-lived challenges/device and 10-minute KeyPackage lifetime. This is intentionally small, not a production storage, privacy, expiry or scaling policy. Server candidate errors are bounded codes and responses are private/no-store. The existing native media admission helper is internal-test-only; no actual attachment routes or file recovery are mounted by this stage.

**Release gates:** real two-browser fresh-group restart including replacement device, independent fingerprint re-verification and real genuine MLS plaintext/ciphertext boundaries; browser storage rollback/interruptions, stale proof/receipt and revoked device denial, actual DB migration rehearsal and concurrency review; independent security review, production writer fence, encrypted attachments, explicit backup format and recovery, multi-device/group design and full supported-client compatibility before broader rollout. No claim that all messages or history are E2EE; no production enablement.
