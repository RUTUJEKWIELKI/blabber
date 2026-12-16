# Safe publication retries

This applies only to immediate single posts made by the regular composer, including polls and already uploaded attachments. Threads, articles, scheduled posts, quotes, replies, bot clients and older callers without an attempt continue on their original paths. Uploading a file is not itself idempotent.

## Contract

- The browser submits an optional `attempt: { authorId, key }` to `post.create`. The author must match the session. The key is a fresh cryptographic UUIDv4 per submission, not a hash of the message. An unchanged retry can use the copy in the current draft. Without writable storage only the mounted editor can retain the attempt. A separate submission after acknowledgement gets a new key even for identical text.
- The API binds the UUID to validated, canonically ordered input including audience, image URLs, alt text and poll order. The post, audience and receipt commit together. A racing loser rolls back and reads the winner. Only the winning publication dispatches notifications; this is not guaranteed delivery if the server stops before dispatch.
- The receipt is not a cache. Replay returns a current readable card or fails closed. Reusing the same key with changed input is a conflict, not a new post. A deleted or hidden post is not restored by retry. Do not silently mint a replacement key after an uncertain result.
- Storage cost is one fixed-size receipt plus identifiers and indexes per successful keyed publication. No body, attachment URL, response or raw key is stored there. Hard deletion nulls the post reference but retains the consumed key hash and payload digest to prevent delayed resurrection. Deleting the account cascades to its receipts. There is no time-based purge; any future retention limit requires a matching expiry boundary on accepted retries.

## Rollout and backout

Apply `20261218010000_post_publish_receipt` and regenerate Prisma before deploying the supporting API, then ship the composer. Older servers may ignore new fields and therefore cannot provide retry protection. Do not mix old and new writers during rollout. Keep the table and API support while previously saved drafts can still retry. To back out, stop accepting affected submissions rather than discarding receipts or silently retrying without keys. No production migration is part of this change.

CI runs the opt-in PostgreSQL test in `packages/api/src/routers/post-publish.pg.test.ts` against a disposable migrated fixture and verifies a receipt survives dump/restore and rollback of a write. Neither test performs a down migration.
