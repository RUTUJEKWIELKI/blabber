# Native private messaging: release boundary

The native candidate uses the existing Incommon Fastify API, PostgreSQL and
private object storage. It does not need a Matrix homeserver, Caddy proxy or a
new account service. It is not a Signal implementation, and local integration
proof is not an independent security audit. Production is prohibited at the
candidate gate. See the [cutover acceptance plan](native-mls-cutover-plan.md)
for the ordinary Messages transition.

## What the boundary protects

- **New private content:** message text and the authenticated file descriptor
  are encrypted in the browser by the maintained MLS implementation before
  reaching the delivery API. The delivery service receives routing metadata,
  ciphertext, sizes and timestamps. Private object storage receives only the
  opaque encrypted file body. It is never a public upload.
- **Identity and enrollment:** account authentication is necessary but does not
  prove possession of a device key. Each independently enrolled device must
  compare peer fingerprints through an independent channel, approve the exact
  roster, verify the authenticated actual MLS state and obtain matching signed
  exporter-state readiness. A new device is not automatically trusted.
- **Legacy history:** old server-readable messages remain server-readable. They
  must never be advertised as retroactively end-to-end encrypted. A one-way
  transition cannot revoke text, files, screenshots or backups already held by
  participants or the pre-existing service.
- **Recovery:** the optional user-controlled age-encrypted export contains an
  explicitly chosen snapshot of locally verified text history. Restoring it is
  read-only, not a clone of the active MLS signing key, ratchet, attachment keys
  or sender authenticity. A reset retires the device and requires independent
  enrollment and fresh group consent. Losing all keys and backups means losing
  access to the corresponding encrypted history.
- **Metadata:** membership, account and device identifiers, traffic timing and
  envelope sizes are not hidden by MLS. This is not a metadata-anonymity claim.
  A compromised endpoint, malicious peer, compromised web-origin JavaScript or
  dependency can disclose content after decryption. A service can deny, delay
  or omit delivery. E2EE does not make browser code trustworthy by itself.
- **Old client boundary:** an old/stale ordinary application cannot be made
  cryptographically safe by a database trigger; it may attempt a legacy
  request before learning the new fence. The database must deny that write,
  and supported clients must never use ordinary sending after observing the
  closed marker. Do not equate rejecting legacy writes with making every
  historical software version an encrypted client.

## Supported candidate shape and excluded scopes

| Scope | Candidate boundary |
| --- | --- |
| Private human DMs / groups | Base V3 roster: 2–4 human accounts, 1–2 devices each, at most 8 leaves. Independently gated local `wide16` candidate permits 5–8 accounts and at most 16 leaves only in policy-converted ordinary private groups. See [capacity evidence](native-mls-capacity-next.md). |
| Changes of participants and devices | Retire the old native generation; create a fresh independently verified group. No in-place dynamic roster update or silent fallback. |
| Text and files | One encrypted file per event, ciphertext at most 3 MiB; delivery is bounded to 512 events per generation. |
| Retention and quotas | At most 8 generations per conversation and 8 V3 histories per owner in the local candidate. These are pilot resource bounds, not a viable unrestricted production chat capacity. |
| Public channels / public posts / Spaces; private invite-only channels, Space-/Project-linked chats | Not covered by this native candidate. Public content is a different visibility model; private linked/channel scopes need their own verified admission and lifecycle model. |
| Server-operated bots / integrations / live media / calls | Not covered by native private-message MLS. Do not label these E2EE. |
| Full automated cross-device history sync | Not provided by the snapshot archive. |
| Polls, scheduled plaintext sends, server-side search, content previews | Must remain unavailable in a closed private transport unless an independently designed encrypted counterpart has been verified. |

## Dependency and delivery review

The [candidate dependency provenance checkpoint](third-party/native-mls/README.md) records
verified package attestations, exact upstream revisions, notices, and a
fail-closed installed-artifact consistency check. It is not a completed
independent cryptographic or distribution review.

The locked browser dependencies at this stage include `@wireapp/core-crypto`
12.0.0 (published package metadata reports GPL-3.0), `age-encryption` 0.4.0
(BSD-3-Clause), and `matrix-js-sdk` 45.4.0 / its maintained attachment crypto.
Incommon's own root `package.json` declares AGPL-3.0-only. Before shipping any
native crypto to users, verify upstream source provenance, reproduce or review
the published binaries, provide required notices and corresponding source, and
review license compatibility and downstream distribution obligations. Package
manifest declarations are not legal advice or a completed license review.

The disabled-pilot build guard rejects executable Wire/age modules and native
Wire WASM accidentally imported by ordinary Messages. CI must also succeed
with all flags disabled. A hosted Vercel production or preview build with the native pilot accidentally
set to true is also rejected by the build guard. The backend denies hosted
production and preview candidate registration even with misleading development
environment settings.
The ordinary write fence must remain permanent independently of the flag or
frontend version. Never use rollback by reopening plaintext writes; rollback
means an unavailable encrypted composer while the fence remains closed.

## Before any real-account rollout

1. Independent protocol, implementation, supply-chain and web-origin security
   review; resolution and documented regression tests for findings.
2. Rehearse all migrations and application rollback on a disposable snapshot;
   verify immutable transport selection, current authorization and no downgrade.
3. Test supported browsers on real mobile and desktop OS versions, multiple
   devices, offline delivery, device reset, disappearing sessions, stale tabs,
   interrupted writes, and encrypted media on the actual private provider.
4. Review quotas, retention, recovery UX, supported content, moderation and
   abuse reporting, notification hints, operating cost, and performance under
   realistic traffic. Expand fixed pilot bounds safely before general use.
5. Publish truthful supported-mode disclosures and key-loss limitations. Obtain
   explicit rollout authorization; deploy compatible readers and write guards
   before a deliberately controlled first opt-in group. Monitor failures without
   collecting content, encryption keys or recovery secrets.

Generic client error reporting is disabled on both private message routes and
for the entire native candidate document (including delayed async errors after
navigation). Content-free SSE hints and signed read operations are separate
from telemetry. Any future production observability must use an enumerated
error code, not arbitrary exception strings, drafts, payloads, recovery keys
or diagnostic stack text from the crypto engine.

## Next implementation milestones toward general availability

The tested ordinary-message cutover is deliberately explicit and per-thread.
The new local creation and existing-thread policies can require encrypted-only
transport. General availability is more than enabling these flags:

- The local **native-required, not yet ready** creation transport is now
  implemented: a durable explicitly enabled test policy and immutable birth
  marker reject ordinary content from the first DM/group transaction, including
  old binaries and direct SQL; accepted membership and independently verified
  V3 device consent allow only ciphertext, with no legacy archive at birth.
  Existing historical chats remain unchanged by the creation policy. The
  actual browser fixture verified a private message request and explicit
  acceptance, an empty new group then addressed invitations, genuine text and
  mounted encrypted-file upload/download, member removal, stale-device denial
  and a fresh verified successor, including mobile reload. The durable policy
  remains OFF on production. See [required-mode contract](native-mls-required-candidate.md).
- The local mandatory existing-thread policy now implements the protected
  transition for eligible ordinary private human DMs/groups. The durable
  global freeze rejects old ordinary writes before individual conversion;
  bounded conversion preserves the exact original archive audience, previously
  published server-readable history and sender-only held schedules. Fresh
  independently verified MLS consent/readiness is still necessary for new
  ciphertext, with no fabricated historic activation proof. Actual PostgreSQL
  contention/rollback and real canonical browser text/file, member replacement,
  stale responses and same-database flags-OFF restart passed. Existing-account
  policy introduction offers explicit device setup and optional read-only backup;
  no automatic key creation or reset. This policy remains disabled on real
  production. See [existing policy candidate](native-mls-existing-required-candidate.md).
- The split local V3 journal and converted-group capacity tier are implemented
  in bounded test fixtures; replace the remaining pilot-sized **relay** limits
  with pagination, storage quotas, retention/cleanup, safe generation/epoch lifecycle and
  independently verified dynamic group changes using the maintained MLS SDK.
  Test long histories, offline devices, concurrent writes, retries, removal,
  replacement devices and partial delivery under realistic latency and load.
- Integrate key enrollment, verification, independent-device management and
  explicit encrypted recovery into ordinary onboarding/settings, with a useful
  encrypted read-only archive on a replacement device. Do not copy active MLS
  signing keys or ratchets between devices merely to simulate recovery.
- Review and verify production private storage, scoped WASM/CSP on direct and
  SPA route entry, service-worker isolation, honest in-app status/notifications,
  supported browser behavior, operator rollout and rollback. Availability and
  network proof budgets need special attention before removing local-only gates.
