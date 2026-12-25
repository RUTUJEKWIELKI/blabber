# Optional native encrypted history archive

**Local pilot only; not MLS identity recovery.** An archive restores a deliberately selected text snapshot as a read-only document. It never restores an MLS leaf, ratchet, binding key, OPFS vault, delivery cursor, active journal, device enrollment or any permission to join an encrypted conversation. Recovered text is authenticated to the archive's recovery key, not re-authenticated as an original MLS sender event. Do not mix it into a live conversation. Existing ordinary or legacy messages are not collected automatically.

## Encryption format

The frontend uses pinned `age-encryption@0.4.0` (BSD-3-Clause, upstream [Typage](https://github.com/FiloSottile/typage), compatible with the standard [age file format](https://age-encryption.org/v1)). It generates the library's new hybrid identity, beginning `AGE-SECRET-KEY-PQ-1`, and encrypts the bounded JSON snapshot using the corresponding native age recipient. The library implements the complete authenticated encryption file format; Incommon does not design a KDF, ratchet, nonce construction, key wrapping or custom cipher. The recovery key is an additional high-entropy secret, entirely separate from account sign-in or MLS device credentials. Keep it offline with no automatic clipboard sync, URL, log, telemetry or network submission.

The archive validates the exact owner, version, conversation/generation/group/roster labels, strictly ordered bounded text events and size before export and after authenticated import. The only persisted server content is the opaque encrypted byte file, an account-scoped revision, its size and receipt metadata. A recipient-controlled client can upload malformed data, and the server cannot prove payload encryption merely from an age header; the actual client uses the age API and authenticates before parsing. No backup grants conversation membership or read/write access.

## Local API and lifecycle

Both `E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=true` and the separate web flag `VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT=true` are optional and default off; the server additionally requires the native device, text and restart pilots, a matching loopback web origin, test/development mode and no production/preview deployment. Existing private text and group routes are not changed by archive access.

All operations are same-origin credentialed JSON POSTs under `/api/secure-messages/mls/history-archive/`. They require exact `expectedOwnerId`, a live current account and an authoritative recent session/step-up. The server never accepts or receives the recovery key.

- `status` returns the revision, presence, size and update date.
- `save` requires `expectedRevision`, a fresh UUID receipt and canonical base64url opaque ciphertext (maximum 544 KiB). An exact accepted retry returns the prior acknowledgement; changed payload or revision conflicts. Different simultaneous writes cannot both succeed.
- `read` returns only that account's current encrypted bytes, never plaintext. A new signed-in device may retrieve ciphertext and use the separately held key locally.
- `delete` requires exact expected revision, a fresh receipt and explicit `confirm: "delete_history_archive"`. It erases the bytes and increments a retained account tombstone so stale uploads cannot resurrect a deleted archive. Account deletion cascades the archive row.

An archive is optional and user-initiated. Do not claim a browser download proves the key was actually saved. Losing the recovery key means the snapshot cannot be decrypted; resetting an MLS device creates fresh credentials and does not restore old live history. Copies saved outside the service cannot be revoked retroactively.

## Verification

- Focused Vitest exercises the actual age dependency, round-trip, wrong owner/key, corrupted/truncated ciphertext, duplicate/unordered events, oversized data, prohibited active-key fields and malformed authenticated payloads.
- Disposable PostgreSQL/Fastify test `native-mls-history-archive.test.ts`: production/preview gate, current account/session/step-up, owner isolation, exact revision and receipt, concurrent write CAS, deletion tombstone, and direct SQL rollback denial.
- Guarded browser fixture `native-mls-history-archive-browser.mjs`: two independent browser contexts with genuine account cookies, actual age WASM-free browser encryption, ciphertext-only upload, fresh authenticated session opens the same snapshot using the independently supplied key, wrong key refused, no live MLS enrollment or external requests. The synthetic snapshot deliberately does not claim cryptographic recovery of original live message credentials.

Before production, review the age release artifact, dependencies and privacy/retention policy, run mounted UI/export/import against actual locally verified MLS message snapshots, test browser support and logout/account-switch behavior, and ensure the archive feature cannot be enabled independently of a reviewed native messaging release.
