# Post audience rollout and rollback

This release tightens post visibility independently of bot identities, community invitations and rewards. It does not import their migrations. The public status site and its scheduled observer are separate from this release.

## Compatibility and failure behavior

- A publication and its audience belong to the same database transaction. A top-level client must send an explicit audience. Upgrade posting clients with the API; do not make a legacy client compatible by publishing first and setting metadata later.
- Older posts without an audience are author-only. Do not bulk-mark them public. Review and re-save individual posts deliberately; an unavailable audience table or invalid reference must not grant access.
- A reply inherits the parent audience as an upper bound. An unavailable quote target must not leak its original text or metadata; the quoting author's independently readable text can still be shown.
- A pending scheduled post must not look published just because its due time passed. Check the worker and separate scheduled status from a successful publication.
- Post-derived previews and public exports are not valid cache keys for signed-in data. At rollout, invalidate stale CDN representations of earlier public feeds, shares, embeds and link previews, and verify headers on both cache hits and misses. If you cannot invalidate an earlier shared response, retain a restrictive response while its old cache lifetime expires. Do not assume a new `no-store` response retracts an already-cached copy.
- Public object-storage files that were already shared remain reachable independently of post visibility until their object access and caches change. Do not promise retroactive file revocation. Verify the configured private bucket and object policy in staging before claiming private attachments are protected. Never put signing secrets or a presigned URL in logs or exported fixtures.

## Staging release gate

Use only synthetic accounts and a disposable database/bucket. Verify an owner, an accepted follower, a friend/list member, a stranger, and both directions of a block. Check an explicitly public post, a restrictive audience, a legacy post with missing metadata, a scheduled post, a restricted reply ancestor and an unavailable quote. Recheck after a block, schedule publication, audience downgrade, moderation and deletion. Check feed, search, direct reads, interaction metadata and notifications, plus guest export/share paths. Confirm audience rollback does not resurrect older notifications. Validate draft retry, logout/login on the same browser and loss of connection while reading.

Check the local migration ledger from empty PostgreSQL and against a disposable copy before production. Dump and restore into a **different** test database and compare migration checksums and synthetic data; do not use an unrestricted production dump for this test. If the branch adds no migrations, do not apply unrelated ones. Verify scheduled work, alerts and object permissions against the actual staging runtime; green unit tests or an HTTP 200 from /health do not cover those integrations.

## Backout

Stop or feature-disable a regressed reader or writer without weakening authorization. Prefer retaining the fail-closed policy and disabling the faulty surface over rolling the privacy gate back to a revision that exposed legacy rows. If a data rollback is required, restore an approved backup into an isolated recovery database first; compare the ledger and exercise authorization cases before considering a controlled cutover. Production cutover, migrations and purge actions each require their own approval.
