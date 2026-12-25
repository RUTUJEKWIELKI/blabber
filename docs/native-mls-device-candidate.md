# Native MLS device candidate registration

**Development/CI only. Not E2EE, a device trust directory, or a feature to enable in production.** This stage integrates one part of the native MLS research path with real Incommon accounts. The existing Matrix pilot and all ordinary chats are untouched. No native group, recovery export, upload, or delivery API is exposed. Device candidates must not become MLS recipients until a subsequent implementation independently authenticates the actual MLS credentials, pins the verified roster, and validates all epochs and membership changes.

## Local acceptance configuration

The server mounts `/api/secure-messages/mls/device/` only with all of these conditions:

- Explicit `E2EE_NATIVE_MLS_DEVICE_PILOT=true`, and `NODE_ENV=test` or `development`. Neither production Node mode nor Vercel's production or preview environments can mount it, including an accidental true flag.
- `E2EE_NATIVE_MLS_WEB_ORIGIN` exactly equals one configured CORS origin, with HTTPS (or localhost/127.0.0.1 HTTP for local testing).
- The additive migration `20261224170000_native_mls_device_candidate` has been rehearsed and applied to the **disposable** database used for acceptance. These models are intentionally independent of Matrix identity, device, and conversation rows.

There is no new external server or credential service in this stage. All operations use the existing Fastify service, the real Better Auth session with its cookie cache disabled, and durable PostgreSQL rows. Requests are origin-pinned JSON POSTs, reject Authorization headers, have small body limits and per-account/IP budgets, and return no-store responses. Do not retain candidate proof responses as reusable bearer tokens.

## Proof of binding-key possession

Challenge issue, completion, list and revoke actions require a logged-in owner and an exact `expectedOwnerId` to prevent account-switch mistakes. Enrollment and revocation also require the existing step-up policy (a fresh sign-in or a session-scoped verified step-up grant). Every action re-reads the live session and account lifecycle from PostgreSQL; a transaction locks the owner and session before issuing or consuming proof. A stale browser cookie is insufficient.

1. Create a nonextractable ECDSA P-256 signing key locally. Export *only* its 65-byte uncompressed SEC1 public point, encoded canonical unpadded base64url. `POST /challenge` with `{expectedOwnerId,operation:"enroll",bindingPublicKey}`. The server validates the public point and reserves an immutable account UUID and random 16-character lowercase hexadecimal device ID. There is a per-owner active/lifetime device cap and bounded outstanding challenges. No device is established yet.
2. Initialize the candidate MLS client with that exact server-assigned account/device ID and the configured origin's hostname, then obtain the actual raw Ed25519 MLS signature public key (32 bytes, canonical unpadded base64url). No private keys are transmitted. Do not accept an unrelated caller-chosen MLS client identity.
3. Sign the canonical UTF-8 bytes of the following JSON array using WebCrypto ECDSA with SHA-256. The expected signature wire encoding is the 64-byte raw IEEE-P1363 representation, canonical unpadded base64url.

   ```
   [
     "incommon:native-mls-device:v1", "enroll", origin,
     expectedOwnerId, challengeId, deviceId, accountUuid,
     expiresAt, bindingPublicKey, mlsPublicKey
   ]
   ```

   All challenge fields must match the issue response. `expiresAt` uses ISO-8601 UTC with milliseconds. The opaque challenge is unique, expires within two minutes, is tied to the exact database session, and is consumed atomically on successful proof.

4. `POST /complete` with `{expectedOwnerId,challengeId,signature,mlsPublicKey}`. The response contains only the candidate account UUID/device ID, claimed MLS public key, and `{credentialState:"candidate",bindingAuthenticated:true}`. It proves possession of the independent ECDSA binding key. It **does not** prove possession of the MLS private signature key, independent peer verification, or permission to send/receive messages.

For subsequent local opens, `POST /challenge` with `{expectedOwnerId,operation:"check",deviceId}` only issues a challenge to that device's active owner. Sign as above with the literal `"check"` and the previously pinned claimed MLS key; the `/complete` check request **omits** `mlsPublicKey`. The server loads the original claimed MLS key; there is no key replacement. Verify challenge fields and the returned account/device against local durable state before allowing the local candidate client to open. Never silently replace local state after failed proof.

`POST /list` with `{expectedOwnerId}` shows only the owner's candidate IDs and timestamps; `POST /revoke` with `{expectedOwnerId,deviceId}` permanently revokes an owned active candidate. The owner can revoke a lost device after step-up without that lost key. Revocation invalidates its outstanding checks. PostgreSQL prevents in-place changes to identity UUIDs, owner/device/public keys or revival of revoked candidates. User/session deletion cascades dependent rows. Revoked binding keys cannot be re-enrolled while their identity exists. No other user's MLS keys are published from this API.

## Required follow-up before production

- The binding proof does not authorize an asserted MLS key. Verify the actual MLS credential/key using the maintained SDK's authenticated roster identities and independently compare/pin peers' fingerprints before application content can be encrypted or displayed. KeyPackage acceptance must bind verified identity and exact package bytes/ref/expiry to their intended group generation, with independent client verification.
- Separate current active device status from historical encrypted data and from any server-supplied recipient directory. Add account recovery/reset, independent approval of each new device, loss-driven retirement/rekey and ciphertext-only delivery with current roster/session checks on every operation. A future check result alone must never authorize a send; operations must authenticate possession plus current roster/epoch.
- Complete group admission, consent, attachment ACL, local outbox, multi-device recovery, durable stream/order validation, production-specific limits and observability without secrets. Do not enable a plaintext fence as part of this stage.
- Replay, origin pinning, immutable enrollment, one-way revoke and live-session checks are necessary but not a proof of cryptographic identity or a security audit. Production release remains blocked on a complete audited integration.

## Verification

Run the standard server test suite for policy/encoding tests. The CI migrations job additionally runs the candidate proof test against a fresh PostgreSQL instance using the repository's existing local Neon-adapter transport and runs a real HTTP/Better Auth cookie acceptance scenario. Those tests use synthetic accounts and no production services; the latter spawns the actual Fastify entrypoint, not an injected principal.
