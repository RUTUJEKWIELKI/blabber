import assert from "node:assert/strict";
import { test } from "node:test";

import type { Database } from "@blabber/db";
import Fastify from "fastify";

import { exposurePath, registerBotTokenExposureRoute, revokeExposedToken } from "./bot-token-exposure";

const secret = "51".repeat(32);
const personal = "7e".repeat(32);
const oauth = "8f".repeat(32);
const dm = "9a".repeat(32);
const unknown = "6a".repeat(32);
const reference = "commit:" + "ab".repeat(20);
const report = (fingerprint: string) => ({ fingerprint, source: "github" as const, reference });

function fixtures() {
  const tokens = new Map([
    [personal, { id: "personal-id", ownerId: "alice", oauthAppId: null }],
    [oauth, { id: "oauth-id", ownerId: "bob", oauthAppId: "client" }],
  ]);
  let inboxHash: string | null = dm;
  let inboxExpiresAt = new Date(Date.now() + 60_000);
  let expirePosts = false;
  let rotateInbox = false;
  let failReceipt = false;
  const incidents: Array<Record<string, string>> = [];
  const tx = {
    botToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        tokens.get(where.tokenHash) ?? null,
      deleteMany: async ({ where }: { where: { id: string; tokenHash: string; expiresAt: { gt: Date } } }) => {
        assert.ok(where.expiresAt.gt instanceof Date);
        return { count: !expirePosts && tokens.get(where.tokenHash)?.id === where.id && tokens.delete(where.tokenHash) ? 1 : 0 };
      },
    },
    botAccount: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        where.tokenHash === inboxHash ? { id: "dm-id", ownerId: "carol" } : null,
      updateMany: async ({ where, data }: { where: { id: string; tokenHash: string; tokenExpiresAt: { gt: Date } }; data: object }) => {
        assert.deepEqual(data, { tokenId: null, tokenHash: null, tokenExpiresAt: null });
        if (rotateInbox) inboxHash = "ab".repeat(32);
        if (where.id !== "dm-id" || where.tokenHash !== inboxHash || inboxExpiresAt <= where.tokenExpiresAt.gt) return { count: 0 };
        inboxHash = null;
        return { count: 1 };
      },
    },
    botTokenIncident: {
      create: async ({ data }: { data: Record<string, string> }) => {
        if (failReceipt) throw new Error("sensitive exception must not escape");
        incidents.push(data);
        return { id: "receipt" };
      },
    },
  };
  const db = {
    $transaction: async (run: (work: typeof tx) => Promise<void>) => {
      const saved = new Map(tokens);
      const oldHash = inboxHash;
      const n = incidents.length;
      try { await run(tx); } catch (error) {
        tokens.clear();
        for (const [hash, row] of saved) tokens.set(hash, row);
        inboxHash = oldHash;
        incidents.splice(n);
        throw error;
      }
    },
  } as unknown as Database;
  return { db, tokens, incidents, inbox: () => inboxHash, fail: () => { failReceipt = true; },
    rotate: () => { rotateInbox = true; }, expire: () => { expirePosts = true; inboxExpiresAt = new Date(0); } };
}

test("a valid report revokes only matching active credentials and writes private receipts", async () => {
  const store = fixtures();
  for (const hash of [personal, personal, dm, unknown]) await revokeExposedToken(store.db, report(hash));
  assert.equal(store.tokens.has(oauth), true);
  assert.equal(store.tokens.has(personal), false);
  assert.equal(store.inbox(), null);
  await revokeExposedToken(store.db, report(oauth));
  assert.deepEqual(store.incidents, [
    { ownerId: "alice", kind: "personal", source: "github", reference },
    { ownerId: "carol", kind: "dm", source: "github", reference },
    { ownerId: "bob", kind: "oauth", source: "github", reference },
  ]);
  for (const item of store.incidents) assert.equal(Object.keys(item).length, 4);
});

test("a report does not affect a replacement DM token, and expired tokens do not cause false alerts", async () => {
  const rotated = fixtures();
  rotated.rotate();
  await revokeExposedToken(rotated.db, report(dm));
  assert.equal(rotated.inbox(), "ab".repeat(32));
  assert.deepEqual(rotated.incidents, []);
  const expired = fixtures();
  expired.expire();
  for (const hash of [personal, dm]) await revokeExposedToken(expired.db, report(hash));
  assert.deepEqual(expired.incidents, []);
});

test("receipt failure rolls revocation back for retry without disclosure", async () => {
  const store = fixtures();
  store.fail();
  const app = Fastify();
  registerBotTokenExposureRoute(app, { db: store.db, secret, redis: null });
  try {
    const reply = await app.inject({ method: "POST", url: exposurePath, headers: { authorization: `Bearer ${secret}` }, payload: report(personal) });
    assert.equal(reply.statusCode, 503);
    assert.deepEqual(reply.json(), { error: "temporarily_unavailable" });
    assert.ok(store.tokens.has(personal));
    assert.deepEqual(store.incidents, []);
  } finally { await app.close(); }
});

test("intake is opt-in, authenticated, bounded, and returns identical receipts for unknown and matching fingerprints", async () => {
  const store = fixtures();
  const app = Fastify();
  const disabled = Fastify();
  registerBotTokenExposureRoute(app, { db: store.db, secret, redis: null });
  registerBotTokenExposureRoute(disabled, { db: store.db, secret: undefined, redis: null });
  const inject = (payload: unknown, headers: Record<string, string> = {}, url = exposurePath) =>
    app.inject({ method: "POST", url, headers, payload: payload as object });
  const auth = { authorization: `Bearer ${secret}` };
  try {
    assert.equal((await disabled.inject({ method: "POST", url: exposurePath, payload: report(personal) })).statusCode, 404);
    assert.equal((await inject(report(personal))).statusCode, 401);
    assert.equal((await inject(report(personal), { ...auth, origin: "https://example.test" })).statusCode, 401);
    assert.equal((await inject(report(personal), { ...auth, cookie: "session=fixture" })).statusCode, 401);
    assert.equal((await inject({ ...report(personal), token: "not-an-accepted-field" }, auth)).statusCode, 400);
    assert.equal((await inject({ ...report(personal), reference: "https://example.test/" }, auth)).statusCode, 400);
    assert.equal((await inject(report(personal), auth, exposurePath + "?x=y")).statusCode, 400);
    assert.equal((await inject({ ...report(personal), reference: "a".repeat(2000) }, auth)).statusCode, 413);
    assert.ok(store.tokens.has(personal));
    const valid = await inject(report(personal), auth);
    const missing = await inject(report(unknown), auth);
    assert.equal(valid.statusCode, 204);
    assert.equal(missing.statusCode, 204);
    assert.equal(valid.body, "");
    assert.equal(missing.body, "");
    assert.equal(valid.headers["cache-control"], "no-store");
  } finally { await app.close(); await disabled.close(); }
});
