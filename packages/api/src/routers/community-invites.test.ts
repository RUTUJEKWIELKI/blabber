import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";

import { t } from "../index";
import { communityInvitesRouter, rewardThreshold } from "./community-invites";

const env = { ...process.env };
beforeEach(() => {
  delete process.env.BETA_INVITE_ONLY;
  delete process.env.INVITE_REWARD_POINTS;
  delete process.env.REDIS_URL;
});
afterEach(() => { process.env = { ...env }; });

type Invite = {
  id: string; tokenHash: string; issuerId: string; recipientId: string | null;
  acceptedAt: Date | null; revokedAt: Date | null; createdAt: Date; expiresAt: Date; aurora: boolean;
};

function fixture() {
  const rows: Invite[] = [];
  const state = { points: 2, verified: true, blocked: false, deactivated: false, pendingDeletion: false };
  const admin = randomUUID();
  let locks = 0;
  // Account creation is persisted, not calculated when the router reads it.
  // Otherwise a millisecond tick after the router captured `now` could
  // make an actually eligible fixture appear to have been created in the future.
  const accountCreatedAt = new Map<string, Date>();
  const registerAt = (id: string, createdAt: Date) => accountCreatedAt.set(id, createdAt);
  const summary = ({ id, createdAt, expiresAt, aurora }: Invite) => ({ id, createdAt, expiresAt, aurora });
  const db = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        // Exercise the real asynchronous lookup without moving the creation date.
        if (accountCreatedAt.has(where.id)) await new Promise(resolve => setTimeout(resolve, 2));
        return {
          createdAt: accountCreatedAt.get(where.id) ?? new Date(0),
          emailVerified: state.verified, suspendedUntil: null,
        };
      },
    },
    accountState: { findUnique: async () => ({ deactivatedAt: state.deactivated ? new Date() : null }) },
    accountDeletion: { findFirst: async () => state.pendingDeletion ? { id: "x" } : null },
    blockedUser: { findFirst: async () => state.blocked ? { blockerId: "x" } : null },
    $queryRaw: async (parts: TemplateStringsArray, ...args: string[]) => {
      assert.deepEqual(args, [admin]);
      if (parts.join("").includes("FOR UPDATE")) { locks++; return []; }
      return [{ points: state.points }];
    },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
    communityInvite: {
      create: async ({ data }: { data: Invite }) => {
        assert.ok(locks > 0);
        const row = { ...data, id: randomUUID(), acceptedAt: null, revokedAt: null, recipientId: null };
        rows.push(row);
        return summary(row);
      },
      count: async () => rows.length,
      findMany: async ({ select }: { select: Record<string, boolean> }) => {
        assert.deepEqual(Object.keys(select).sort(), ["aurora", "createdAt", "expiresAt", "id"]);
        return rows.filter(r => !r.acceptedAt && !r.revokedAt).map(summary);
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        rows.find(row => row.tokenHash === where.tokenHash),
      updateMany: async ({ where, data }: { where: Partial<Invite>; data: Partial<Invite> }) => {
        assert.equal(where.acceptedAt, null);
        assert.equal(where.revokedAt, null);
        const row = rows.find(row => row.id === where.id && row.issuerId === where.issuerId);
        if (!row || row.revokedAt || row.acceptedAt) return { count: 0 };
        if (data.recipientId && rows.some(r => r.recipientId === data.recipientId)) {
          throw Object.assign(new Error("Recipient already joined"), { code: "P2002" });
        }
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  const as = (id?: string) => t.createCallerFactory(communityInvitesRouter)({
    db, session: id ? { user: { username: "fixture_user", id } } : null,
  } as never);
  const issue = (aurora = false) => as(admin).issue({ ownerId: admin, aurora });
  const accept = (accountId: string, token: string) => as(accountId).accept({ accountId, token });
  return { admin, as, issue, accept, state, rows, registerAt };
}

test("Aurora is cosmetic; recheck current server points and reject forged input", async () => {
  const { admin, as, issue, state } = fixture();
  for (const bad of ["0", "366", "3e2", "-1", "1.5", ""]) assert.equal(rewardThreshold(bad), 3);
  assert.equal(rewardThreshold("365"), 365);
  await assert.rejects(as().issue({ ownerId: admin, aurora: false }), { code: "UNAUTHORIZED" });
  await assert.rejects(as("other").mine({ ownerId: admin }), { code: "FORBIDDEN" });
  await assert.rejects(as(admin).issue({ ownerId: admin, aurora: true, points: 500 } as never), { code: "BAD_REQUEST" });
  assert.equal((await as(admin).mine({ ownerId: admin })).unlocked, false);
  await assert.rejects(issue(true), { code: "PRECONDITION_FAILED" });
  assert.equal((await issue()).aurora, false);
  process.env.INVITE_REWARD_POINTS = "2";
  assert.equal((await issue(true)).aurora, true);
  state.points = 1;
  await assert.rejects(issue(true), { code: "PRECONDITION_FAILED" });
});

test("one-time token is hashed; preview and active list disclose no account details", async () => {
  const { admin, as, issue, rows } = fixture();
  const link = await issue();
  assert.match(link.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(rows[0]?.tokenHash, createHash("sha256").update(link.token).digest("hex"));
  assert.equal(JSON.stringify(rows).includes(link.token), false);
  assert.equal(link.expiresAt.getTime() - link.createdAt.getTime(), 7 * 86_400_000);
  assert.deepEqual(await as().preview({ token: link.token }), { aurora: false, expiresAt: link.expiresAt });
  await assert.rejects(as().preview({ token: "BETA-ABCDE-ABCDE" }), { code: "BAD_REQUEST" });
  const list = await as(admin).mine({ ownerId: admin });
  assert.equal(list.active.length, 1);
  assert.equal(list.points, 2);
  assert.equal(JSON.stringify(list).includes(link.token), false);
});

test("self, old accounts, cross-session and blocked claims fail; duplicates cannot earn points", async () => {
  const { admin, as, issue, accept, state, registerAt } = fixture();
  const first = await issue();
  const second = await issue();
  // Both contenders registered after both invites existed, so the duplicate
  // assertion exercises recipient uniqueness, not an earlier age rejection.
  registerAt("new", second.createdAt);
  registerAt("racer", second.createdAt);
  for (const account of [admin, "existing"]) assert.deepEqual(await accept(account, first.token), { accepted: false });
  await assert.rejects(as("other").accept({ accountId: "new", token: first.token }), { code: "FORBIDDEN" });
  state.blocked = true;
  assert.equal((await accept("new", first.token)).accepted, false);
  state.blocked = false;
  const results = await Promise.all([accept("new", first.token), accept("racer", first.token)]);
  assert.equal(results.filter(r => r.accepted).length, 1);
  const winner = results[0]?.accepted ? "new" : "racer";
  assert.equal((await accept(winner, second.token)).accepted, false);
  assert.equal(await as().preview({ token: first.token }), null);
  const owner = await as(admin).mine({ ownerId: admin });
  assert.equal(owner.points, 2);
  assert.equal(owner.active.length, 1);
});

test("revocation is owner-only and idempotent; revoked links still count against quota", async () => {
  const { admin, as, issue, accept, rows, registerAt } = fixture();
  const link = await issue();
  registerAt("new", link.createdAt);
  await as("other").revoke({ id: link.id, ownerId: "other" });
  assert.ok(await as().preview({ token: link.token }));
  for (let i = 0; i < 2; i++) await as(admin).revoke({ id: link.id, ownerId: admin });
  assert.equal((await accept("new", link.token)).accepted, false);
  const expired = await issue();
  registerAt("new-for-expired", expired.createdAt);
  rows[1]!.expiresAt = new Date(0);
  assert.equal((await accept("new-for-expired", expired.token)).accepted, false);
  for (let i = 0; i < 3; i++) await issue();
  await assert.rejects(issue(), { code: "TOO_MANY_REQUESTS" });
});

test("unverified, deactivated and deleting issuers cannot invite; no closed-beta bypass", async () => {
  const { as, issue, accept, state, registerAt } = fixture();
  const link = await issue();
  registerAt("new", link.createdAt);
  for (const flag of ["verified", "deactivated", "pendingDeletion"] as const) {
    state[flag] = !state[flag];
    await assert.rejects(issue(), { code: "FORBIDDEN" });
    assert.equal(await as().preview({ token: link.token }), null);
    state[flag] = !state[flag];
  }
  process.env.BETA_INVITE_ONLY = "true";
  await assert.rejects(issue(), { code: "FORBIDDEN" });
  assert.equal(await as().preview({ token: link.token }), null);
  assert.equal((await accept("new", link.token)).accepted, false);
});
