# Secure inbox assurance follow-up (2026-12-24)

This is an engineering hardening and verification record for the **experimental,
separate secure inbox**, based on stage 2 (#76, `d85c14d9`). It is not a
cryptographic certification, deployment approval, or a claim that ordinary
Incommon Messages use E2EE. Keep the rollout flags OFF.

## Changes informed by review

| Boundary | Correction and regression evidence |
| --- | --- |
| Device verification | Bind the user's confirmation to the exact seven-symbol SDK SAS presentation and live transaction; ignore stale verifier completion, prevent duplicate confirmation. |
| Account binding | Use the authoritative database session for step-up and check that it and the account are still eligible at credential handoff. Concurrent enrollments share a generation; competing resets rotate it once. |
| Recovery | Do not reuse the previous session's recovery file, restore input or confirmation UI. Require actual saving acknowledgment, validate the returned binding and identity generation, and stop stale restore work after close. |
| Client lifecycle | On cancellation abort network and clear credentials promptly, retain the native browser single-writer lock until asynchronous Rust SDK initialization settles and the actual client is stopped. |
| Attachments | Reject invalid descriptors, cap actual streamed bytes, cancel/discard partial transfers, check session cancellation around WASM, never inline active plaintext attachments. |
| User-facing state | An unsuccessful send stays blocked until a fresh successful check; keep only the local draft, never resend over ordinary chat. Display the correct scope in all 26 UI languages. |
| Gateway | Bound startup validates a restored app-service registration, removes orphans when switching modes; add a repeatable native test and a CI relay workflow. |

## Observed results

- Full web test suite: **1,206/1,206** (132 test files), started before the two
  additional SDK initialization lifecycle regressions were added. Those **2/2**
  lifecycle regressions were separately executed on the final implementation.
- Broker: **10/10** test/subtest nodes with disposable migrated PostgreSQL
  16.9 and Fastify, including the credential handoff, generation and group
  permission checks using a fixture relay.
- Attachment regressions include a real loopback TCP/HTTP round trip with Matrix
  Rust/WASM, verified bytes and absence of the synthetic canary/file metadata
  in the observed HTTP transport.
- Real Synapse 1.167.1 and upstream checksum-verified Caddy 2.11.9: gateway,
  synthetic account provisioning, device login, whoami, logout and HTTP 401 on
  the former token. Five local registration-state restoration tests passed.
- A fresh production-mode web build with **real local Fastify, PostgreSQL,
  Synapse and Caddy** passed the separate Chromium browser pair smoke, including
  real account signup, recovery setup, sealed invitation and acceptance,
  independent seven-symbol SAS comparison, Megolm send wire format and
  recipient-side decrypted text (not local echo).
- Extended browser scenario: encrypted file upload and byte-identical download;
  observed backup upload; on a fresh recipient browser a different synthetic
  account's recovery key was rejected and the correct key restored room
  sessions. Historical text was absent by default, appeared only after explicit
  opt-in with uncertain sender provenance, disappeared on opt-out, and historical
  file download was not offered. External browser requests were blocked; no
  secret-bearing traces or messages were retained.

These observations are from local disposable infrastructure, not hosted
production. Test commands and setup are in the
[stage-2 acceptance record](e2ee-stage2-qa.md) and
[relay matrix](e2ee-release-matrix.md). The implementation delegates
cryptographic operations to the maintained
[Matrix SDK](https://matrix-org.github.io/matrix-js-sdk/) and follows the
[Matrix Client-Server specification](https://spec.matrix.org/latest/client-server-api/).
The wrapper does not replace independent review of those operations.

## Release blockers

| Unresolved area | Release requirement |
| --- | --- |
| Legacy and side channels | Ordinary DM/group/channel history and writes, story replies, mini-chat, bot/integration endpoints and live/calls are separate. A real cutover needs a persistent per-conversation protection floor, authorization on every legacy mutation, and a rollback rehearsal with stale clients and scheduled jobs. See [inbox scope](e2ee-inbox-scope.md). |
| Dynamic group membership | Pilot rooms are sealed; removing or adding people requires a new room today. No claim for rekeying live membership or excluding removed devices during concurrent delivery. |
| Recovery | Simultaneous initial secret-storage setup by different trusted devices is not made atomic by the application. Test conflict/recovery, backup loss and key version changes, and decide a durable provisioning policy before a default-on release. |
| Multi-device and revocation | New-device recovery was tested in the pair. Full enroll/remove/rekey races and real-device testing remain open. Issued Matrix access tokens may outlive Incommon logout until expiry (configured max 10 minutes) absent explicit revocation; prior entitled copies cannot be recalled. |
| Deployment | Production exact relay/API origins, document CSP/MIME, no third-party executable code, mobile browser storage/eviction and rollback require verification in staging. Existing generic web templates are not a production-ready Matrix deployment. |
| Security review | Independent protocol/integration review, current SDK/dependency advisory assessment, incident and privacy/retention review. The browser/operator build and endpoint security remain trust assumptions. |

No changes were made to production, existing messages, keys, or credentials.
Passing these checks does **not** justify a claim of absolute security.
