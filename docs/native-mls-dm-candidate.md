# Native MLS private DM candidate

**Development/CI only, never production.** This fixed-pair preview connects the native MLS account/device prerequisites to an existing accepted private Incommon DM. It is not a switch for ordinary messages; the legacy thread and all Matrix pilot paths remain unchanged. The native conversation has its own ciphertext stream and MLS group identity. No old plaintext message, new legacy message, channel, group, attachment, bot, or live call is upgraded here. There is deliberately no fallback from a native send to plaintext.

The server requires the existing native device pilot and an exact allowed web origin, plus `E2EE_NATIVE_MLS_DM_PILOT=true`, explicit development/test Node mode and the additive disposable schema migration `20261224180000_native_mls_dm_candidate`. Both candidate device and DM APIs are absent in production. Never apply this migration to production before the complete implementation audit and rollout approval; although the routes stay off, the migration installs lifecycle triggers on existing tables.

## Control plane

The only modeled conversation is an accepted private human-to-human DM with two active participants and one independently approved candidate device per participant. Lookup is scoped to the exact already-authorized DM, not a global credentials directory. Current access policy, bilateral blocks, live sessions, account suspension/deactivation/deletion, settled invitations, non-revoked devices and exact roster are rechecked. The conversation row, both users in stable order, active device rows, session row and generation row serialize admission against relevant mutations. No new server or cryptographic microservice is needed; this is ordinary Fastify plus PostgreSQL.

Every action uses an authenticated cookie session with the existing cache bypass, a fresh one-use operation challenge and a binding-key proof. For action `a` with an exact JSON payload string `payload`, compute its SHA-256 digest encoded canonical unpadded base64url. Request `POST /api/secure-messages/mls/conversation/challenge` with:

```
{expectedOwnerId,deviceId,conversationId,action,payloadDigest}
```

Sign the fixed JSON transcript (UTF-8 ECDSA P-256/SHA-256 raw 64-byte signature):

```
["incommon:native-mls-operation:v1",action,origin,expectedOwnerId,
 challengeId,deviceId,conversationId,expiresAt,payloadDigest]
```

Execute with the same selectors and `{challengeId,signature,payload}`. The server verifies exact payload digest, owner/device/session/origin/action/conversation/expiry and consumes the challenge atomically on successful operation. Errors return bounded generic codes; no private key, bearer capability or message plaintext is needed. A failed operation does not authorize another payload. Retries require a fresh exact-scope proof. Small challenge, account, IP, event and package limits are test-only controls, not production capacity planning.

## Lifecycle

- `status {}` obtains unverified candidate credentials for the eligible peer or the selected fixed roster, group/epoch/generation and retained independent approval proofs.
- `request {peerDeviceId}` reserves generation 1 and a random immutable group ID. Both selected device records are in the roster. Compute `rosterHash` by SHA-256 over JSON `[conversationId,1,groupId,roster]` where roster records are sorted by owner ID and converted to arrays `[origin,expectedOwnerId,accountUuid,deviceId,bindingPublicKey,mlsPublicKey]`.
- Each client must independently compare/pin the other device fingerprint and actual local MLS identity before sending `consent {generation,rosterHash}`. These signatures are retained as exact proofs. A valid binding-key proof by itself never proves the claimed separate MLS key or human identity.
- Only after both consents, the invited peer publishes a signed opaque one-use KeyPackage via `publishPackage {generation,bytes,signature}`. The signature transcript includes the exact identity, conversation, group, generation, roster hash and package bytes. The coordinator's `claimPackage {generation}` may retry for the same package and group while pending; a digest tombstone prevents assigning those bytes to another group. No unapproved or third party can claim it.
- Coordinator sends `commit {generation,receipt,bytes,welcome}` after actual client MLS checks; the durable first ordered event atomically changes epoch 0 to 1 and enters **quarantined** state. Only the peer sees the Welcome. A recipient must verify the independently approved binding signatures and use the maintained MLS library to authenticate the actual group ID, exact credential fingerprints, exact roster and epoch; malformed or substituted KeyPackages/Welcome/Commit must fail closed.
- Both clients separately attest `confirm {generation,rosterHash,epoch:1}` only after that actual roster validation. A truthful relay accepts no application data until both signed confirmations exist. Each client must also verify the peer's retained independent proof; the server's active flag alone is insufficient. Opaque `send {generation,receipt,bytes}` then accepts application messages, once per exact receipt. `read {generation,after}` pages the same ordered stream. A lost acknowledgment can safely retry exact bytes under the same receipt and a new operation challenge; receipt reuse with altered payload is rejected.
- Device retirement, roster/permission/transport changes, blocks, relevant relationship/account lifecycle transitions or invitations invalidate the generation permanently. Locking ensures server admission succeeds before retirement commits or subsequently denies. This cannot recall ciphertext or content a recipient already possesses. No automatic reactivation/restart, group extension, new device catch-up or history recovery exists in this stage. No plaintext fence is installed.

## Acceptance boundaries

Server-side tests use synthetic opaque bytes to verify durable control-plane authorization/locking and delivery. The server does not parse or certify raw opaque data as MLS ciphertext; the separately pinned, maintained MLS client authenticates and decrypts it. This preview is not a formal MLS/cryptographic audit. The separate browser acceptance must demonstrate genuine encrypted bytes, authenticated remote decryption, independent peer verification and no local-state rollback after reload/retry before any product claim. A compromised web origin can serve altered client code; independent key verification remains essential. Runtime deployment/authorization, message recovery, safe multi-device and group membership/rekey, encrypted attachment integration, production retention and cumulative quotas, browser compatibility, independent audit and rollout migration testing remain explicit gates.

