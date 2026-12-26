# Native-required private conversations (local candidate)

This stage adds a separate birth-closed transport to the ordinary private
Messages directory. It does not convert an existing conversation, does not
retroactively encrypt any legacy content, and does not enable production.

## Independent creation policy

The schema migration creates one durable database policy, initially disabled:
`native_mls_creation_policy.id = 'private-human'`. Neither migrating, starting
the server nor changing an application feature flag changes that policy.
Only an explicitly authorized disposable local fixture may enable it:

```sql
UPDATE "native_mls_creation_policy"
SET enabled = true
WHERE id = 'private-human';
```

The database sets its activation timestamp. The enabled policy is irreversible
within that database; disabling an app flag is not a request to revert the
policy or reopen any conversation. Use a fresh disposable database to exercise
the disabled state. Do not execute this activation on a production database.

The creation API separately requires
`E2EE_NATIVE_MLS_REQUIRED_PILOT=true`, all existing local V3 prerequisites,
the exact loopback web origin, and a non-hosted development/test runtime.
This does not require or imply
`E2EE_NATIVE_MLS_CUTOVER_PILOT=true`; historic cutover remains separate.
Simultaneous Matrix private creation is not supported by this native-required
gate. If the persistent database requires native creation but an ordinary
application cannot safely create that transport, it must refuse new eligible
private conversations rather than fall back to plaintext or Matrix.

## Atomic birth and rollback boundary

For an eligible new private DM or group, the ordinary create transaction must
insert a conversation with `plaintextWritesClosed = true` **from its first
INSERT**, and create its immutable `NativeMlsRequired` marker in the same
transaction. The marker is not a native group, encryption proof, or legacy
archive marker. It persists across feature-flag changes and active group
replacement. Existing `NativeMlsCutover` continues to mean an independently
approved historic transition with a separately controlled read-only archive.

A database-internal immutable creation witness binds the actual initial fence
and full creating transaction ID. Every birth reads and share-locks the durable
policy; a concurrent policy enable cannot silently race an old writer's
creation. Deferred final-state constraints refuse eligible new private rows
without the required birth marker, including old binaries and direct SQL.
A marker cannot be added to a pre-existing empty or archived conversation, nor
to a row first inserted open and closed afterward. Tracked conversation IDs
cannot be rekeyed to evade the deferred check. The legacy message, message-meta
and channel-comment guards reject tracked ordinary writes immediately as well
as preserving the permanent closed fence. A transaction that attempts an
incompatible transport cannot commit.

Private native-required text and files never use the legacy upload lease, the
old plaintext announcement, or the unsupported disappearing-message setting.
Ordinary group name, artwork, description, membership and other routing
metadata are still visible to the service; these are not E2EE claims.
The database and server fence V1/V2, Matrix, historic-cutover activation and
ordinary-write paths. A privileged database owner capable of disabling
constraints/triggers is outside this old-binary/direct-DML boundary.

Public channels, Spaces, project-linked chat, separate bot conversations and
live media remain excluded transports. Project exemption is checked using the
actual project relation at transaction commit, not a caller-provided label.
Tracked post-policy excluded conversations cannot later be reclassified or
orphaned into unrestricted ordinary private conversations. A newly created
excluded conversation that would become a private orphan must be retained in
its excluded scope or removed with the parent resource in an explicit future
flow; the local candidate rejects an unsafe detach rather than silently
converting its content. Pre-policy legitimate historical Space/project
detach semantics remain unchanged. No existing conversations are
unilaterally closed by the new birth policy.

## Pending versus encrypted active

The ordinary directory identifies this immutable transport as
`native-required`, distinct from historic `native`. There is no plaintext
composer, legacy archive, server-readable message preview or ordinary unread
content for it, even when the candidate frontend/transport flag is off.
An unavailable required transport must stay unavailable rather than downgrade.

A new required group is **not yet encrypted** merely because its ordinary
plaintext writes are closed. The selected V3 group still needs every active
account represented, independently compared exact device fingerprints,
explicit signed per-leaf consent, one-use scoped key packages, recipient-only
Welcome, and signed matching actual MLS exporter-state readiness. Only the
ready active generation can deliver encrypted application events. Accepted
private rosters are bounded to 2–4 human accounts, 1–2 devices each, at most
8 leaves; pending group invitations and a one-person group cannot start MLS.
An ordinary DM request must actually be accepted before admission, even for
"following"/"nobody" request preferences. Signed independent group consent
remains mandatory after that acceptance; blocks, pending membership, account
lifecycle and device-revocation checks still deny, and changes retire the
current group. Historic native candidates retain their prior stricter bilateral
DM privacy predicate.

The V3 status response adds `nativeRequired: true|false` and an exact
currently admitted `caller` device record, bound to the authoritative live
session and signed operation. For required conversations
`plaintextWritesClosed=true`, `nativeCutover=null`, `cutoverAvailable=false`,
`cutoverBlocked=null`, and the historic activation-approval arrays remain
empty. There is no extra historic-cutover approval because no legacy writes
ever opened. A current active MLS group still requires the existing independent
peer checks before sending or rendering. Device loss, membership changes and
fresh generations keep the birth marker closed and never restore plaintext.

## Verification and release

Migration 50 is additive and leaves the durable policy disabled. Fresh
PostgreSQL 16 migration application/repeat and generated-schema comparison
have no differences. The required gate has dedicated default-off, hosted
preview/production, origin and Matrix-ambiguity tests. The dedicated real
PostgreSQL/Fastify hostile test passed on all 50 migrations: policy enable
commit/rollback ordering, an obsolete repeatable-read snapshot, direct old
creation and story-to-DM plaintext rejection, witness and tracked ID
immutability, project/Space/excluded reclassification, raw legacy settings,
accepted DM request versus pending denial, selected-device consent/readiness,
and competing transport rejection. Its opaque transport fixtures do not by
themselves establish cryptographic assurance; mounted real browser MLS
acceptance is a separate check. This remains a local bounded pilot, subject to all
independent security, browser/provider, lifecycle, retention, recovery,
scalability, licensing and operator rollout gates in
[native-mls-release-boundary.md](native-mls-release-boundary.md).
