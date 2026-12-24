/**
 * Opt-in local-only benchmark. Calls real tRPC procedures against a migrated,
 * disposable PostgreSQL database. Includes Prisma/SQL and policy work, not HTTP,
 * client rendering, external push delivery, Redis or production network latency.
 * See docs/interaction-performance.md for the command and methodology.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../prisma/generated/client.ts";
import { postRouter } from "../../api/src/routers/post.ts";
import { chatRouter } from "../../api/src/routers/chat.ts";

const url = new URL(process.env.DATABASE_URL || "");
assert.equal(process.env.CI, "true");
assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env.RUN_WRITE_BENCH, "1");
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
assert.ok(["postgres:", "postgresql:"].includes(url.protocol));
assert.ok([...url.searchParams].every(([key, value]) => key === "schema" && value === "public"));
assert.equal(url.username, "blabber");
assert.equal(url.pathname, "/blabber_test");
const runs = Number(process.env.WRITE_BENCH_RUNS || 40);
assert.ok(Number.isInteger(runs) && runs >= 5 && runs <= 200);
const db = new PrismaClient({ adapter: new PrismaNeon({ connectionString: url.toString() }), log: [{ emit: "event", level: "query" }] });
let queries = 0;
db.$on("query", () => { queries++; }); // Record counts only; no SQL, payloads, user identifiers or tokens.
const owner = randomUUID(), peer = randomUUID(), conversationId = randomUUID();
const caller = (id) => ({ db, session: { user: { id, username: "test_user" } } });
const post = postRouter.createCaller(caller(owner)), chat = chatRouter.createCaller(caller(owner));
const like = postRouter.createCaller(caller(peer));
const samples = new Map();
async function measure(name, collect, fn) {
  const count = queries, start = performance.now();
  const result = await fn();
  if (collect) {
    const group = samples.get(name) || [];
    group.push({ ms: performance.now() - start, sql: queries - count });
    samples.set(name, group);
  }
  return result;
}
try {
  await db.user.createMany({ data: [owner, peer].map(id => ({
    id, name: "Synthetic fixture", email: id + "@example.test", username: "write_" + id.slice(0, 8),
  })) });
  await db.conversation.create({ data: { id: conversationId, type: "dm", createdById: owner,
    participants: { create: [{ userId: owner, status: "active", role: "owner" }, { userId: peer, status: "active", role: "member" }] },
  } });
  // Each loop creates a distinct new post and a DM; every like targets another
  // account and exercises notification visibility, rather than a cheap self-like.
  for (let i = -5; i < runs; i++) {
    const collect = i >= 0;
    const created = await measure("post.create", collect, () => post.create({
      content: "Ordinary fixture post " + i, meta: { visibility: "public" }, attempt: { authorId: owner, key: randomUUID() },
    }));
    const apply = (liked) => like.toggleLike({ id: created.id, liked });
    assert.equal((await measure("like", collect, () => apply(true))).liked, true);
    assert.equal((await measure("unlike", collect, () => apply(false))).liked, false);
    const sent = await measure("chat.sendMessage", collect, () => chat.sendMessage({
      conversationId, clientMessageId: randomUUID(), content: "Ordinary fixture message " + i,
    }));
    assert.equal(sent.conversationId, conversationId);
  }
  for (const [operation, rows] of samples) {
    const sorted = rows.map(r => r.ms).sort((a, b) => a - b);
    const q = rows.map(r => r.sql).sort((a, b) => a - b);
    const quantile = (xs, p) => xs[Math.ceil(xs.length * p) - 1];
    console.log(JSON.stringify({ operation, runs, p50Ms: +quantile(sorted, .50).toFixed(2), p95Ms: +quantile(sorted, .95).toFixed(2), medianSqlEvents: quantile(q, .50) }));
  }
} finally {
  try {
    await db.job.deleteMany({ where: { type: "push-send", dedupeKey: { in: (await db.message.findMany({ where: { conversationId }, select: { id: true } })).map(row => "push-message:" + row.id) } } });
    await db.messageMeta.deleteMany({ where: { conversationId, senderId: owner } });
    await db.conversation.deleteMany({ where: { id: conversationId } });
    await db.postMetaSocial.deleteMany({ where: { authorId: owner } });
    await db.user.deleteMany({ where: { id: { in: [owner, peer] } } });
  } finally { await db.$disconnect(); }
}
