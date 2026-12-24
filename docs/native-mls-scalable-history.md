# Native private history scaling: implementation sequence

This note describes the next release gate; it does not claim general-availability
capacity or measured production throughput. The V3 candidate currently uses an
ordered, signed read cursor (`after`) and a 16-envelope response; the database
primary key `native_mls_v3_envelope(conversationId,generation,seq)` already
supports the scoped ordered query. The server admission cap is 512 events per
generation, and the local encrypted journal retains up to 500 records. Eight
generations and eight V3 histories per owner are local-only safeguards.

## Why not just increase the limits?

`DurableDmJournal` stores a structured-cloned state including the cursor,
ratchet operation phase, exact pending outbox, unobserved own delivery receipts,
nonextractable cache key and encrypted timeline. Each operation commits the
whole record, and the maintained MLS engine's OPFS writes cannot be committed
atomically with that IndexedDB record. Simply raising the cap would increase
write amplification, storage quota pressure, load time and time spent under the
device Web Lock, and makes crash recovery harder to reason about. A cursor must
never jump over an event just because the user does not want to display it.

## Immediate bounded improvements

- Display only recent verified locally encrypted history initially. Earlier
  pages are explicit, bounded local decryption, not a server plaintext search.
  Do not remove cursor, exact receipt checks, operation journal or verified
  roster checks to make the view faster. Retained-history export is explicitly
  bounded and read-only; it does not promise to recover active ratchets.
- Avoid duplicate device possession handshakes only where the first exact
  scoped V3 status already proves the same current binding key and session,
  returns the exact immutable authenticated caller identity, and is verified
  against the local device before opening the MLS engine. Enrollment and other
  protocols retain their separate device verification. No reused bearer
  credentials or cached authorization. The prior path required two standalone
  device HTTP calls per V3 action in addition to the signed status; measure the
  difference in a real browser, not a hypothetical production latency.
- Keep content-free account wakeups and bounded signed reads; monitor only
  counts, stable response codes, latency and resource usage without recipient
  IDs or encrypted/plaintext payloads. Sustained owner contention fails closed.

## Local implementation evidence

The bounded local timeline-window tests use 105 AES-GCM protected cached
records: initial 50-message window decrypts exactly 50 records, and exact
attachment lookup decrypts only its single selected descriptor. Deliberate
older-page requests expand within the same 500-record retention boundary.
Scoped proof tests use real WebCrypto signatures and reject wrong caller
identity or failed proof before opening the Wire engine. These are local
resource and authorization checks, not a measured improvement to production
latency. The actual browser fixture independently counts endpoint calls.

## Next migration and crash acceptance

1. Introduce a versioned IndexedDB journal metadata store and encrypted timeline
   rows keyed by exact protocol/owner/device/conversation/generation/roster plus
   seq. Store unobserved exact outbox receipts separately. Write each proved
   receive transition, cursor and encrypted timeline row in one IDB transaction.
   Never re-use a different ratchet state after a failed OPFS/IDB transition;
   quarantine after ambiguous crash before changing any cursor. Migrate existing
   records only after validation; an incomplete migration is unavailable, not
   a reconstructed or cleared history.
2. Add real window queries and explicit ciphertext quotas on the database and
   object storage, per active generation and account, separately from transport
   identity. Do not silently drop event ranges still needed for cryptographic
   catch-up. Define a durable retained low watermark, validated gap detection,
   a visible verified history-unavailable state, and a retention/rekey policy
   before deleting ciphertext. Prefix retention must preserve exact replay
   tombstones and never allow sequence reuse or rollback. The original archive
   ACL and retired generation isolation must remain permanent.
3. Exercise at least 1,000 sequential synthetic messages and mixed files,
   offline catch-up in bounded pages, interrupted cache write, lost ACK, stale
   generation, out-of-order/missing/duplicate event, fresh-device restore,
   removal, current-account/session expiry, and storage-full conditions on
   actual PostgreSQL and Chromium plus supported physical browsers. Verify
   retained data size and count by query, memory and elapsed client/server time
   with a fixed documented fixture; compare before/after rather than promising
   a latency result. An unsupported or unready client must never fall back to
   ordinary writing.
4. Extend the roster/generation lifecycle only using maintained authenticated
   MLS SDK operations with independently reviewed proofs. The present fresh
   sealed-roster restart is deliberately not scalable dynamic membership or
   key-transparent cross-device delivery. Test old devices cannot recover new
   epoch data and new devices cannot retroactively access retired history.

Do not enable the default creation policy on production merely because the
required-mode local flow works. Capacity, lifecycle, independent security and
supply-chain review, real storage policy and rollback are separate release
requirements.
