import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { communityGameReportsRouter } from "./community-game-reports";

type Report = { gameId: string; reporterId: string; reason: string };
type Game = { id: string; status: string; title: string; description: string; url: string };
const sample = { id: "game", status: "approved", title: "Orbit", description: "An orbit puzzle", url: "https://studio.publisher.games/orbit" };
const fixture = () => {
  const members = { staff: randomUUID(), a: randomUUID(), b: randomUUID() };
  const reports = new Map<string, Report>();
  const games: Game[] = [{ ...sample }, { ...sample, id: "pending", status: "pending" }];
  const state = { hidden: false, deactivated: false, deleting: false, suspended: false };
  let locked = 0, lookup = 0, grouped = 0;
  const db = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        role: where.id === members.staff ? "moderator" : "user",
        twoFactorEnabled: true,
        suspendedUntil: where.id === members.a && state.suspended ? new Date(Date.now() + 60_000) : null,
      }),
    },
    accountState: { findUnique: async ({ where }: { where: { userId: string } }) =>
      state.deactivated && where.userId === members.a ? { deactivatedAt: new Date() } : null },
    accountDeletion: { findFirst: async ({ where }: { where: { userId: string } }) =>
      state.deleting && where.userId === members.a ? { id: "deletion" } : null },
    $transaction: async (run: (tx: unknown) => unknown) => run(db),
    $queryRaw: async (parts: TemplateStringsArray, ...params: unknown[]) => {
      const sql = parts.join("?");
      if (sql.includes("FOR SHARE")) {
        locked++;
        assert.match(sql, /"status" = 'approved'/);
        return games.filter(game => game.status === "approved" && game.id === params[0]).map(({ id }) => ({ id }));
      }
      lookup++;
      assert.match(sql, /"blocked_user"/);
      assert.match(sql, /"account_deletion"/);
      assert.match(sql, /"account_state"/);
      assert.equal(params[0], members.a);
      const game = games.find(game => game.status === "approved" && game.id === params[1]);
      return state.hidden || !game ? [] : [game];
    },
    communityGame: {
      findMany: async ({ where, take, select, orderBy }: {
        where: { status: string; reports: object; id?: { gt: string } };
        take: number; select: object; orderBy: object;
      }) => {
        assert.equal(where.status, "approved");
        assert.deepEqual(where.reports, { some: {} });
        assert.deepEqual(select, { id: true, title: true, description: true, url: true });
        assert.deepEqual(orderBy, { id: "asc" });
        assert.equal(take, 25);
        return games.filter(game => game.status === where.status &&
          (!where.id || game.id > where.id.gt) &&
          [...reports.values()].some(report => report.gameId === game.id)).slice(0, take);
      },
    },
    communityGameReport: {
      createMany: async ({ data, skipDuplicates }: { data: Report; skipDuplicates: boolean }) => {
        assert.equal(skipDuplicates, true);
        assert.ok(locked > 0 && lookup > 0);
        const key = `${data.gameId}:${data.reporterId}`;
        if (reports.has(key)) return { count: 0 };
        reports.set(key, data);
        return { count: 1 };
      },
      groupBy: async ({ by, where }: { by: string[]; where: { gameId: { in: string[] }; game: { status: string } } }) => {
        grouped++;
        assert.deepEqual(by, ["gameId", "reason"]);
        assert.deepEqual(where.game, { status: "approved" });
        const rows = new Map<string, { gameId: string; reason: string; _count: { _all: number }; _max: { createdAt: Date } }>();
        for (const { gameId, reason } of reports.values()) {
          if (!where.gameId.in.includes(gameId)) continue;
          const key = gameId + ":" + reason;
          const row = rows.get(key) ?? { gameId, reason, _count: { _all: 0 }, _max: { createdAt: new Date("2026-03-19T10:00:00Z") } };
          row._count._all++;
          rows.set(key, row);
        }
        return [...rows.values()];
      },
    },
  };
  const as = (id?: string) => communityGameReportsRouter.createCaller({
    db, session: id ? { user: { username: "fixture_user", id, role: "admin" } } : null,
  } as never);
  return { as, reports, games, state, members, readCalls: () => ({ locked, lookup, grouped }) };
};

test("game reports are authenticated, accept only an ID plus a fixed reason, and never fetch the game", async t => {
  const { as, members, reports } = fixture();
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("No fetches in game reports"); });
  const input = { id: sample.id, reason: "phishing" as const };
  await assert.rejects(as().submit(input), { code: "UNAUTHORIZED" });
  await assert.rejects(as(members.a).submit({ ...input, url: sample.url } as never), { code: "BAD_REQUEST" });
  await assert.rejects(as(members.a).submit({ ...input, reporterId: members.b } as never), { code: "BAD_REQUEST" });
  await assert.rejects(as(members.a).submit({ ...input, reason: "free-form evidence" } as never), { code: "BAD_REQUEST" });
  const answers = await Promise.all([
    as(members.a).submit(input), as(members.a).submit(input), as(members.a).submit(input),
  ]);
  assert.deepEqual(answers, Array.from({ length: 3 }, () => ({ reported: true })));
  assert.deepEqual(await as(members.a).submit({ ...input, reason: "spam" }), { reported: true });
  assert.equal(reports.size, 1);
  assert.deepEqual([...reports.values()][0], { gameId: sample.id, reporterId: members.a, reason: "phishing" });
  assert.equal(network.mock.callCount(), 0);
});

test("hidden, unapproved and missing games have the same report result", async () => {
  const { as, games, members, reports, state } = fixture();
  const caller = as(members.a);
  const submit = (id: string) => caller.submit({ id, reason: "other" });
  await assert.rejects(submit("unknown"), { code: "NOT_FOUND" });
  await assert.rejects(submit("pending"), { code: "NOT_FOUND" });
  state.hidden = true;
  await assert.rejects(submit(sample.id), { code: "NOT_FOUND" });
  state.hidden = false;
  games[0]!.url = "https://www.incommon.rocks/";
  await assert.rejects(submit(sample.id), { code: "NOT_FOUND" });
  games[0]!.url = sample.url;
  for (const flag of ["deactivated", "deleting"] as const) {
    state[flag] = true;
    await assert.rejects(submit(sample.id), { code: "FORBIDDEN" });
    state[flag] = false;
  }
  assert.equal(reports.size, 0);
});

test("only active moderators can read bounded triage aggregates, never reporter identities", async () => {
  const { as, games, members, reports, readCalls } = fixture();
  const moderator = as(members.staff);
  await assert.rejects(as().queue(), { code: "UNAUTHORIZED" });
  await assert.rejects(as(members.a).queue(), { code: "FORBIDDEN" });
  await assert.rejects(moderator.queue({ cursor: "x", limit: 500 } as never), { code: "BAD_REQUEST" });
  assert.deepEqual(await moderator.queue(), { items: [], nextCursor: null });
  assert.equal(readCalls().grouped, 0);
  await as(members.a).submit({ id: sample.id, reason: "phishing" });
  reports.set("second", { gameId: sample.id, reporterId: members.b, reason: "spam" });
  reports.set("pending", { gameId: "pending", reporterId: members.a, reason: "spam" });
  const result = await moderator.queue();
  assert.deepEqual(result, { items: [{
    id: sample.id, title: sample.title, description: sample.description, host: "studio.publisher.games",
    reportCount: 2, reasons: { phishing: 1, spam: 1 }, lastReportedAt: "2026-03-19T10:00:00.000Z",
  }], nextCursor: null });
  assert.ok(!JSON.stringify(result).includes(members.a) && !JSON.stringify(result).includes(members.b));
  games[0]!.status = "removed";
  assert.deepEqual(await moderator.queue(), { items: [], nextCursor: null });
});

test("triage cursor returns at most 24 reported games without selecting the next page's reports", async () => {
  const { as, games, reports, members } = fixture();
  for (let i = 0; i < 27; i++) {
    const id = "g" + String(i).padStart(2, "0");
    games.push({ ...sample, id });
    reports.set(id, { gameId: id, reporterId: members.a, reason: "broken_link" });
  }
  const first = await as(members.staff).queue({});
  assert.equal(first.items.length, 24);
  assert.equal(first.nextCursor, "g23");
  const second = await as(members.staff).queue({ cursor: first.nextCursor ?? undefined });
  assert.deepEqual(second.items.map(game => game.id), ["g24", "g25", "g26"]);
  assert.equal(second.nextCursor, null);
});
