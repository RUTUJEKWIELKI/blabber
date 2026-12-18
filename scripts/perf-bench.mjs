#!/usr/bin/env node
/**
 * Seed + benchmark for the hot read paths (feed, notifications,
 * conversation list, unread counts, search).
 *
 * REQUIRES a disposable Postgres database. Never point this at
 * production: --seed writes synthetic users/posts/messages tagged
 * with the `perf-bench` prefix, --clean deletes them again.
 *
 * Usage:
 *   DATABASE_URL=postgres://... node scripts/perf-bench.mjs --seed
 *   DATABASE_URL=postgres://... node scripts/perf-bench.mjs --bench
 *   DATABASE_URL=postgres://... node scripts/perf-bench.mjs --clean
 *   DATABASE_URL=postgres://... node scripts/perf-bench.mjs --seed --bench --clean
 *
 * Options: --users=N (minimum 2, default 200) --posts=N (default 5000)
 *          --messages=N (default 5000) --runs=N (default 20)
 *
 * Requires the `pg` driver (pnpm add -Dw pg). Queries mirror the shapes
 * the tRPC routers issue (see docs/performance.md); they measure the
 * database, not HTTP/tRPC overhead.
 */

const args = new Set(process.argv.slice(2));
const opt = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : fallback;
};
const USERS = opt("users", 200);
const POSTS = opt("posts", 5000);
const MESSAGES = opt("messages", 5000);
const RUNS = opt("runs", 20);
const PREFIX = "perf-bench";
for (const [option, value, minimum] of [
  ["users", USERS, 2], ["posts", POSTS, 0], ["messages", MESSAGES, 0], ["runs", RUNS, 1],
]) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    console.error(`--${option} must be an integer >= ${minimum}.`);
    process.exit(2);
  }
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is required (use a disposable database, never production).");
  process.exit(2);
}
if (!args.has("--seed") && !args.has("--bench") && !args.has("--clean")) {
  console.error("Pass at least one of --seed, --bench, --clean.");
  process.exit(2);
}

let pg;
try {
  pg = await import("pg");
} catch {
  pg = null;
}

if (!pg) {
  console.error(
    "The `pg` package is not installed; install it (pnpm add -Dw pg) or run the SQL in docs/performance.md with psql.",
  );
  process.exit(2);
}

const client = new pg.default.Client({ connectionString: databaseUrl });
await client.connect();

const now = new Date();
const userId = (i) => `${PREFIX}-user-${i}`;

async function seed() {
  console.log(`Seeding ${USERS} users, ${POSTS} posts, ${MESSAGES} messages...`);
  for (let i = 0; i < USERS; i++) {
    await client.query(
      `INSERT INTO "user" (id, name, email, username, "createdAt", "updatedAt")
       VALUES ($1,$2,$3,$4,$5,$5) ON CONFLICT (id) DO NOTHING`,
      [userId(i), `Perf Bench ${i}`, `${PREFIX}${i}@example.invalid`, `${PREFIX}${i}`, now],
    );
  }
  // Follows: user 0 follows everyone (feed "following" shape).
  for (let i = 1; i < USERS; i++) {
    await client.query(
      `INSERT INTO "follow" ("followerId","followingId","createdAt") VALUES ($1,$2,$3)
       ON CONFLICT DO NOTHING`,
      [userId(0), userId(i), now],
    );
  }
  for (let i = 0; i < POSTS; i++) {
    await client.query(
      `INSERT INTO "post" (id, content, "authorId", "createdAt", "updatedAt")
       VALUES ($1,$2,$3,$4,$4) ON CONFLICT (id) DO NOTHING`,
      [
        `${PREFIX}-post-${i}`,
        `perf bench post ${i} #perfbench lorem ipsum dolor sit amet`,
        userId(i % USERS),
        new Date(now.getTime() - i * 60_000),
      ],
    );
  }
  await client.query(
    `INSERT INTO "conversation" (id, type, "createdById", "createdAt", "updatedAt", "lastMessageAt")
     VALUES ($1,'group',$2,$3,$3,$3) ON CONFLICT (id) DO NOTHING`,
    [`${PREFIX}-conv`, userId(0), now],
  );
  const participantCount = Math.min(USERS, 50);
  for (let i = 0; i < participantCount; i++) {
    await client.query(
      `INSERT INTO "conversation_participant" ("conversationId","userId",role,status,"joinedAt")
       VALUES ($1,$2,'member','active',$3) ON CONFLICT DO NOTHING`,
      [`${PREFIX}-conv`, userId(i), now],
    );
  }
  for (let i = 0; i < MESSAGES; i++) {
    await client.query(
      `INSERT INTO "message" (id, "conversationId", "senderId", content, "createdAt")
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
      [
        `${PREFIX}-msg-${i}`,
        `${PREFIX}-conv`,
        userId(i % participantCount),
        `perf bench message ${i}`,
        new Date(now.getTime() - i * 30_000),
      ],
    );
  }
  for (let i = 0; i < 500; i++) {
    await client.query(
      `INSERT INTO "notification" (id, "recipientId", "actorId", type, "createdAt")
       VALUES ($1,$2,$3,'LIKE',$4) ON CONFLICT (id) DO NOTHING`,
      [`${PREFIX}-notif-${i}`, userId(0), userId(1 + (i % (USERS - 1))), new Date(now.getTime() - i * 60_000)],
    );
  }
  await client.query('ANALYZE "user", "follow", post, conversation, conversation_participant, message, notification');
}

const BENCHES = [
  {
    name: "feed latest (post.list, limit 20)",
    sql: `SELECT id FROM "post" WHERE "parentId" IS NULL
          AND ("scheduledAt" IS NULL OR "scheduledAt" <= now())
          ORDER BY "createdAt" DESC, id DESC LIMIT 21`,
    params: [],
  },
  {
    name: "feed following (authorId IN followed)",
    sql: `SELECT id FROM "post" WHERE "parentId" IS NULL AND "authorId" IN
          (SELECT "followingId" FROM "follow" WHERE "followerId" = $1)
          ORDER BY "createdAt" DESC, id DESC LIMIT 21`,
    params: [userId(0)],
  },
  {
    name: "search posts (contains insensitive)",
    sql: `SELECT id FROM "post" WHERE content ILIKE $1 ORDER BY "createdAt" DESC LIMIT 21`,
    params: ["%perfbench%"],
  },
  {
    name: "notifications list (limit 20)",
    sql: `SELECT id FROM "notification" WHERE "recipientId" = $1
          ORDER BY "createdAt" DESC, id DESC LIMIT 21`,
    params: [userId(0)],
  },
  {
    name: "notifications unread count",
    sql: `SELECT count(*) FROM "notification" WHERE "recipientId" = $1 AND "readAt" IS NULL`,
    params: [userId(0)],
  },
  {
    name: "chat thread page (limit 50)",
    sql: `SELECT id FROM "message" WHERE "conversationId" = $1
          ORDER BY "createdAt" DESC LIMIT 50`,
    params: [`${PREFIX}-conv`],
  },
  {
    name: "chat unread groupBy (batched)",
    sql: `SELECT "conversationId", count(*) FROM "message"
          WHERE "senderId" <> $1 AND "deletedAt" IS NULL
          AND "conversationId" = $2 GROUP BY "conversationId"`,
    params: [userId(0), `${PREFIX}-conv`],
  },
  {
    name: "user search (name/username contains)",
    sql: `SELECT id FROM "user" WHERE name ILIKE $1 OR username ILIKE $1 LIMIT 20`,
    params: ["%perf%"],
  },
];

async function bench() {
  console.log(`Benchmarking (${RUNS} runs each, median reported)...`);
  for (const { name, sql, params } of BENCHES) {
    const times = [];
    for (let i = 0; i < RUNS; i++) {
      const start = performance.now();
      await client.query(sql, params);
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
    console.log(`${name.padEnd(42)} median ${median.toFixed(2)} ms  p95 ${p95.toFixed(2)} ms`);
  }
  console.log("Tip: run EXPLAIN ANALYZE on any slow query above; see docs/performance.md.");
}

async function clean() {
  console.log("Deleting perf-bench rows...");
  // Cascades remove posts/messages/notifications of these users.
  await client.query(`DELETE FROM "conversation" WHERE id = $1`, [`${PREFIX}-conv`]);
  await client.query(`DELETE FROM "user" WHERE id LIKE $1`, [`${PREFIX}-user-%`]);
}

// Do not leave a half-created fixture (or half-cleaned database) on a
// constraint failure. Timings below must run outside these transactions.
async function fixtureWrite(operation) {
  await client.query("BEGIN");
  try {
    await operation();
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

try {
  if (args.has("--seed")) await fixtureWrite(seed);
  if (args.has("--bench")) await bench();
  if (args.has("--clean")) await fixtureWrite(clean);
} finally {
  await client.end();
}

