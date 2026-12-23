# Publishing, likes and messages: latency and acknowledgement

A button changing immediately is not proof of a committed write. These flows
distinguish local feedback, a successful API acknowledgement and a refreshed
feed or thread:

- **Like:** the heart and count update locally on the first click. A rejected
  write rolls that action back. New clients send the desired state; repeating
  the same request no longer reverses the action. Older clients may omit the
  field to keep their toggle behavior. The server still checks current post
  visibility and returns a viewer-filtered count.
- **Post:** the composer immediately shows posting progress. The draft stays
  on the device until acknowledgement; failed uploads or writes are not
  presented as published. An acknowledged standalone post in the Home
  composer gets an **Open post** link without waiting for a slow or offline
  feed refresh. Private, scheduled or warning-gated post bodies are never
  injected into a ranked feed. On initial creation the transaction loads the
  author and any poll options, not interaction rows that cannot yet exist.
  A replay uses the full current-read policy, not the initial response.
- **Direct message:** a plain-text send immediately appears as **Sending**
  and frees the text box for the next draft. Failure restores the submitted
  draft unless the sender has edited or cleared it. A retry or reopening the
  same unchanged plain draft uses the same server receipt. Attachment,
  scheduled and reply payloads keep their own IDs. Sender-scoped receipts
  prevent another participant's equal client ID from acknowledging this
  message. Only an authoritative read advances a visible bubble beyond
  **Sending**. Draft text is not added to metrics.

## Measurements

The ordinary data path was exercised on disposable local PostgreSQL using
real Prisma, tRPC middleware and the actual write handlers. This is not a
production measurement, concurrent-load benchmark, or end-to-end HTTP
latency. The fixture has two active accounts in one DM; every like targets
the other account's post (including notification checks). Each sample creates
a fresh public text post with a receipt and no mention, likes it, unlikes it,
and sends a new plain DM with a receipt. Each version used five discarded
warmups and 40 sequential observations per operation, on a fresh migrated
database. Counts include transaction SQL events emitted by Prisma. Percentiles
use nearest rank.

| Operation | Baseline SQL → changed SQL (median) | Baseline p50 / p95 (ms) | Changed p50 / p95 (ms) |
|---|---:|---:|---:|
| Publish standalone post | 13 → 7 | 28.00 / 39.16 | 13.68 / 18.94 |
| Like | 34 → 33 | 57.44 / 81.58 | 47.71 / 55.78 |
| Unlike | 17 → 16 | 32.44 / 43.66 | 25.87 / 31.79 |
| Send plain DM | 20 → 16 | 38.32 / 57.25 | 27.16 / 32.26 |

A second changed-code run concurrent with other checks reproduced all four
SQL counts, **not** the timing: its p50 / p95 were 28.74 / 68.74, 105.95 /
263.53, 55.59 / 117.03, and 69.91 / 240.08 ms respectively. Lower query
counts are repeatable in this fixture; elapsed-time gains are not established
for production. SMS, push delivery, cold starts, mobile network latency, media
uploads and the full auth/session HTTP stack are not part of this table.

To reproduce, provision a **disposable** PostgreSQL database on loopback,
with user `blabber` and database `blabber_test`, set `DATABASE_URL` to it,
install the workspace's locked dependencies and run:

```sh
export CI=true NODE_ENV=test RUN_WRITE_BENCH=1
(cd packages/db && pnpm exec prisma generate && pnpm exec prisma migrate deploy)
(cd apps/server && node --import tsx --import ../../packages/db/test/local-postgres.mjs ../../packages/db/test/measure-interactions.mjs)
```

The benchmark uses a unique isolated fixture and deletes its own data. It
rejects a non-loopback database. To compare a prior revision, use the same
script and database setup on both revisions; older clients' unknown
`liked` field is ignored by the old API, so the alternating baseline actions
exercise the same transitions. Compare with equivalent host load.

## Browser and production checks

`e2e/post-responsiveness.spec.ts` holds the actual outgoing write, verifies
visible feedback before release, and waits for real confirmation. It checks
that retry/refetch does not manufacture a duplicate. Example Chromium
observations (one sample per viewport, real local Fastify + PostgreSQL;
input event to the animation frame after the DOM change):

| Feedback | Desktop (1440px) | Phone viewport (390px) |
|---|---:|---:|
| Posting indicator | 16.9 ms | 21.0 ms |
| Like pressed | 24.9 ms | 25.8 ms |
| Sending bubble | 17.4 ms | 18.5 ms |

This is a browser-frame proxy, not hardware display timing or a physical
phone benchmark. Tests attach their raw measurements and assert ordering,
not a fragile wall-clock threshold.

On a deployed service, **Admin → Monitoring → API response times** shows the
count, errors, average, p50 and p95 for `post.create`, `post.toggleLike` and
`chat.sendMessage` even when reads dominate the recent request window.
No traffic is shown as unknown latency, not zero. These timings describe
handler work after the session/ingress gates, from this process's last 500
tRPC samples; they reset on restart and do not aggregate replicas.
