import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";

import { authenticateBotDM } from "../lib/bot-account";
import { botAccountRouter } from "./bot-account";

// Do not touch a configured Redis instance or trust developer-specific
// admin bootstrap settings in these self-contained router tests.
const redis = process.env.REDIS_URL;
const admins = process.env.ADMIN_EMAILS;
before(() => {
  delete process.env.REDIS_URL;
  delete process.env.ADMIN_EMAILS;
});
after(() => {
  if (redis === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = redis;
  if (admins === undefined) delete process.env.ADMIN_EMAILS;
  else process.env.ADMIN_EMAILS = admins;
});

const id = "c123456789012345678901234";
const details = { handle: "Weather_Bot", name: "Weather", bio: "Local forecasts." };

// Deliberately return extra fields from the DB doubles: only the explicit
// profile projection may cross the tRPC boundary, even to the bot owner.
function fixture() {
  const owner = {
    id: "owner", name: "Owner", username: "alice", email: "owner@example.test", emailVerified: true,
    role: "admin", suspendedUntil: null as Date | null, isPrivate: false,
  };
  const bot = {
    ...details, id, ownerId: owner.id, owner, enabled: false, createdAt: new Date(), updatedAt: new Date(),
    tokenId: null as string | null, tokenHash: null as string | null, tokenExpiresAt: null as Date | null,
  };
  const state = {
    deleting: false, deactivated: false, count: 1, conflict: "", block: null as null | { blockerId: string; blockedId: string },
  };
  const audits: { actorId: string; targetId: string; action: string }[] = [];
  const db = {
    $transaction: async (run: (tx: unknown) => Promise<unknown>, options: { isolationLevel: string }) => {
      assert.equal(options.isolationLevel, "Serializable");
      if (state.conflict) throw { code: state.conflict };
      return run(db);
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === owner.id ? owner : {
          id: where.id, email: null, role: where.id === "other-admin" ? "admin" : "user",
          suspendedUntil: null, isPrivate: false,
        },
    },
    accountState: {
      findUnique: async ({ where }: { where: { userId: string } }) =>
        where.userId === owner.id && state.deactivated ? { deactivatedAt: new Date() } : null,
    },
    accountDeletion: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        where.userId === owner.id && state.deleting ? { id: "deletion" } : null,
    },
    blockedUser: {
      findFirst: async ({ where }: { where: { OR: { blockerId: string; blockedId: string }[] } }) =>
        where.OR.find((row) => row.blockerId === state.block?.blockerId && row.blockedId === state.block.blockedId),
    },
    adminAuditLog: {
      create: async ({ data }: { data: typeof audits[number] }) => audits.push(data),
    },
    botAccount: {
      count: async () => state.count,
      findMany: async ({ where }: { where: { ownerId: string } }) => where.ownerId === owner.id ? [bot] : [],
      findUnique: async ({ where }: { where: { id?: string; tokenHash?: string } }) =>
        where.id === id || where.tokenHash === bot.tokenHash ? bot : null,
      create: async ({ data }: { data: Partial<typeof bot> }) => Object.assign(bot, data),
      update: async ({ where, data }: { where: Partial<typeof bot>; data: Partial<typeof bot> }) => {
        if (where.ownerId !== owner.id || where.id !== id ||
            (where.enabled !== undefined && where.enabled !== bot.enabled)) throw { code: "P2025" };
        return Object.assign(bot, data);
      },
    },
  };
  const caller = (who: string | null) => botAccountRouter.createCaller({
    // Fresh sign-in: issuing a bot token requires step-up confirmation.
    db, session: who ? {
      user: { username: "fixture_user", id: who, role: "admin" },
      session: { id: "session-" + who, createdAt: new Date() },
    } : null,
  } as never);
  const authenticate = (token?: string) => authenticateBotDM(db as never, token && "Bearer " + token);
  return { owner, bot, state, audits, caller, api: caller(owner.id), authenticate };
}

test("session and current database admin role are required; never accept an owner or enabled flag", async () => {
  const { caller, api, audits } = fixture();
  await assert.rejects(caller(null).create(details), { code: "UNAUTHORIZED" });
  assert.deepEqual(await caller("user").permissions(), { canCreate: false, limit: 10 });
  await assert.rejects(caller("user").create(details), { code: "FORBIDDEN" });
  await assert.rejects(api.create({ ...details, ...{ ownerId: "user" } }), { code: "BAD_REQUEST" });
  await assert.rejects(api.create({ ...details, ...{ enabled: true } }), { code: "BAD_REQUEST" });
  await assert.rejects(api.create({ ...details, handle: "not valid" }), { code: "BAD_REQUEST" });
  await assert.rejects(api.create({ ...details, name: "A\u202eB" }), { code: "BAD_REQUEST" });
  await assert.rejects(api.create({ ...details, bio: "https://xvideos.com/" }), { code: "BAD_REQUEST" });
  assert.deepEqual(audits, []);
});

test("bootstrap email grants require verification, and owner eligibility is checked on every request", async () => {
  const { api, owner, state } = fixture();
  owner.role = "user";
  owner.emailVerified = false;
  process.env.ADMIN_EMAILS = owner.email;
  try {
    assert.equal((await api.permissions()).canCreate, false);
    await assert.rejects(api.create(details), { code: "FORBIDDEN" });
    owner.emailVerified = true;
    assert.equal((await api.permissions()).canCreate, true);
    owner.isPrivate = true;
    await assert.rejects(api.create(details), { code: "FORBIDDEN" });
    owner.isPrivate = false;
    state.deleting = true;
    await assert.rejects(api.create(details), { code: "FORBIDDEN" });
    state.deleting = false;
    state.deactivated = true;
    await assert.rejects(api.create(details), { code: "FORBIDDEN" });
  } finally {
    delete process.env.ADMIN_EMAILS;
  }
});

test("creation is disabled, canonical and attributed; the handle is immutable", async () => {
  const { api, audits } = fixture();
  assert.deepEqual(await api.permissions(), { canCreate: true, limit: 10 });
  const result = await api.create(details);
  assert.equal(result.enabled, false);
  assert.equal(result.canManage, true);
  assert.equal(result.handle, "weather_bot");
  assert.deepEqual(result.owner, { id: "owner", name: "Owner", username: "alice" });
  assert.equal("tokenHash" in result, false);
  await assert.rejects(api.update({ id, ...details }), { code: "BAD_REQUEST" });
  const updated = await api.update({ id, name: "Forecast", bio: "" });
  assert.equal(updated.name, "Forecast");
  assert.equal(updated.handle, result.handle);
  assert.deepEqual(audits.map((a) => [a.actorId, a.targetId, a.action]), [
    ["owner", id, "bot.create"], ["owner", id, "bot.update"],
  ]);
});

test("cap and competing transactions cannot silently overwrite a reserved handle", async () => {
  const { state, api, audits } = fixture();
  state.count = 10;
  await assert.rejects(api.create(details), { code: "CONFLICT" });
  state.count = 1;
  for (const conflict of ["P2002", "P2034"]) {
    state.conflict = conflict;
    await assert.rejects(api.create(details), { code: "CONFLICT" });
  }
  assert.deepEqual(audits, []);
});

test("other admins and ordinary viewers cannot modify, impersonate, or list a bot", async () => {
  const { caller, audits, bot } = fixture();
  bot.enabled = true;
  for (const [actor, code] of [["user", "FORBIDDEN"], ["other-admin", "NOT_FOUND"]] as const) {
    const api = caller(actor);
    assert.deepEqual(await api.list(), []);
    await assert.rejects(api.update({ id, name: "Change", bio: "" }), { code });
    await assert.rejects(api.setEnabled({ id, enabled: false }), { code: "NOT_FOUND" });
    await assert.rejects(api.issueToken({ id }), { code });
    await assert.rejects(api.revokeToken({ id }), { code: "NOT_FOUND" });
  }
  assert.equal(bot.enabled, true);
  assert.deepEqual(audits, []);
});

test("profiles respect both block directions and hide disabled, private and unavailable owners", async () => {
  const { caller, api, owner, state, bot } = fixture();
  const viewer = caller("user");
  await assert.rejects(viewer.get({ id }), { code: "NOT_FOUND" });
  assert.equal((await api.get({ id })).enabled, false);
  bot.enabled = true;
  bot.tokenExpiresAt = new Date(Date.now() + 60_000);
  const profile = await viewer.get({ id });
  assert.equal(profile.canManage, false);
  assert.equal(profile.tokenExpiresAt, null);
  assert.deepEqual(profile.owner, { id: owner.id, name: owner.name, username: owner.username });
  for (const [blockerId, blockedId] of [["owner", "user"], ["user", "owner"]] as const) {
    state.block = { blockerId, blockedId };
    await assert.rejects(viewer.get({ id }), { code: "NOT_FOUND" });
  }
  state.block = null;
  owner.isPrivate = true;
  await assert.rejects(viewer.get({ id }), { code: "NOT_FOUND" });
  owner.isPrivate = false;
  state.deactivated = true;
  await assert.rejects(viewer.get({ id }), { code: "NOT_FOUND" });
  state.deactivated = false;
  state.deleting = true;
  await assert.rejects(viewer.get({ id }), { code: "NOT_FOUND" });
  state.deleting = false;
  owner.suspendedUntil = new Date(Date.now() + 60_000);
  await assert.rejects(viewer.get({ id }), { code: "NOT_FOUND" });
});

test("one-time DM credentials rotate, expire, and cannot survive revocation or disable/re-enable", async (t) => {
  const prior = process.env.BOT_EXTENDED_TOKENS_ENABLED;
  t.after(() => {
    if (prior === undefined) delete process.env.BOT_EXTENDED_TOKENS_ENABLED;
    else process.env.BOT_EXTENDED_TOKENS_ENABLED = prior;
  });
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "false";
  const { api, authenticate, bot, audits, owner } = fixture();
  await assert.rejects(api.issueToken({ id }), { code: "NOT_FOUND" });
  await api.setEnabled({ id, enabled: true });
  const first = await api.issueToken({ id });
  assert.match(first.token, /^ibdm_[\w-]{43}$/);
  assert.equal(bot.tokenHash, createHash("sha256").update(first.token).digest("hex"));
  assert.deepEqual(await authenticate(first.token), { id, ownerId: "owner", tokenId: bot.tokenId });
  assert.equal(await authenticate(first.token.replace("ibdm_", "ibot_")), null);
  assert.equal(await authenticate(undefined), null);
  assert.equal((await api.list())[0]?.tokenExpiresAt?.getTime(), first.expiresAt.getTime());
  assert.doesNotMatch(JSON.stringify([await api.list(), audits]), /ibdm_|tokenHash|tokenId/);
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "true";
  assert.ok(await authenticate(first.token));
  const next = await api.issueToken({ id });
  assert.match(next.token, /^ibdm_[\w-]{64}$/);
  process.env.BOT_EXTENDED_TOKENS_ENABLED = "false";
  assert.equal(await authenticate(first.token), null);
  assert.ok(await authenticate(next.token));
  bot.tokenExpiresAt = new Date(0);
  assert.equal(await authenticate(next.token), null);
  const third = await api.issueToken({ id });
  await api.revokeToken({ id });
  assert.equal(await authenticate(third.token), null);
  const last = await api.issueToken({ id });
  await assert.rejects(api.issueToken({ id }), { code: "TOO_MANY_REQUESTS" });
  owner.isPrivate = true;
  assert.equal(await authenticate(last.token), null);
  owner.isPrivate = false;
  owner.role = "user";
  assert.equal(await authenticate(last.token), null);
  await assert.rejects(api.setEnabled({ id, enabled: true }), { code: "FORBIDDEN" });
  await api.setEnabled({ id, enabled: false });
  owner.role = "admin";
  await api.setEnabled({ id, enabled: true });
  assert.equal(bot.tokenHash, null);
  assert.equal(bot.tokenId, null);
  assert.equal(bot.tokenExpiresAt, null);
  assert.equal(await authenticate(last.token), null);
});
