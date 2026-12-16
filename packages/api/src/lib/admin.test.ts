import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ALL_PERMISSIONS,
  FlagCache,
  ROLE_PERMISSIONS,
  SuspensionCache,
  activeUserCount,
  bucketByUtcDay,
  can,
  cohortRetention,
  dauWauMau,
  effectiveRole,
  getFlag,
  isAdmin,
  isSuspended,
  maintenanceAllowsPath,
  normalizeRole,
  parseAdminEmails,
  permissionsFor,
  shouldBlockForMaintenance,
  suspensionBlocksPath,
  weekStart,
  writeAudit,
  writeErrorLog,
} from "./admin";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/admin.test.ts
// (packages/api has no test runner of its own; everything here is pure —
// fake rows/loaders in, assertions out, no DB.)

test("normalizeRole only accepts moderator/admin", () => {
  assert.equal(normalizeRole("admin"), "admin");
  assert.equal(normalizeRole("moderator"), "moderator");
  assert.equal(normalizeRole("user"), "user");
  assert.equal(normalizeRole("superadmin"), "user");
  assert.equal(normalizeRole(undefined), "user");
  assert.equal(normalizeRole(null), "user");
});

test("permission map: admin has all, moderator is a strict subset, user none", () => {
  assert.deepEqual(permissionsFor("admin"), [...ALL_PERMISSIONS]);
  assert.deepEqual(permissionsFor("user"), []);
  for (const permission of ROLE_PERMISSIONS.moderator) {
    assert.ok(ALL_PERMISSIONS.includes(permission), permission);
  }
  // Moderators moderate content but cannot escalate privileges or flip flags.
  assert.equal(can("moderator", "reports.review"), true);
  assert.equal(can("moderator", "users.suspend"), true);
  assert.equal(can("moderator", "users.role"), false);
  assert.equal(can("moderator", "users.verify"), false);
  assert.equal(can("moderator", "flags.manage"), false);
  assert.equal(can("moderator", "maintenance.manage"), false);
  assert.equal(can("moderator", "audit.view"), false);
  assert.equal(can("admin", "maintenance.manage"), true);
  assert.equal(can("user", "dashboard.view"), false);
});

test("parseAdminEmails splits, trims, lowercases, drops junk", () => {
  const emails = parseAdminEmails(" Boss@Example.com, second@example.com;not-an-email\nthird@example.com ");
  assert.deepEqual([...emails].sort(), ["boss@example.com", "second@example.com", "third@example.com"]);
  assert.equal(parseAdminEmails(undefined).size, 0);
  assert.equal(parseAdminEmails("").size, 0);
});

test("ADMIN_EMAILS requires proof of mailbox ownership and preserves stored roles", () => {
  const admins = parseAdminEmails("boss@example.com");
  assert.equal(effectiveRole({ role: "user", email: "Boss@example.com" }, admins), "user");
  assert.equal(effectiveRole({ role: "user", email: "Boss@example.com", emailVerified: false }, admins), "user");
  assert.equal(effectiveRole({ role: "user", email: "Boss@example.com", emailVerified: true }, admins), "admin");
  assert.equal(effectiveRole({ role: "moderator", email: "boss@example.com" }, admins), "moderator");
  assert.equal(effectiveRole({ role: "moderator", email: "boss@example.com", emailVerified: true }, admins), "admin");
  assert.equal(effectiveRole({ role: "moderator", email: "mod@example.com" }, admins), "moderator");
  assert.equal(effectiveRole({ role: "admin", email: "a@example.com" }, admins), "admin");
  assert.equal(effectiveRole({ email: null }, admins), "user");
  assert.equal(isAdmin({ role: "user", email: "boss@example.com", emailVerified: true }, admins), true);
  assert.equal(isAdmin({ role: "moderator", email: "mod@example.com" }, admins), false);
});

test("isSuspended compares strictly against now", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  assert.equal(isSuspended({ suspendedUntil: new Date("2026-12-16T00:00:00Z") }, now), true);
  assert.equal(isSuspended({ suspendedUntil: "2026-12-15T12:00:00Z" }, now), false);
  assert.equal(isSuspended({ suspendedUntil: new Date("2026-12-01T00:00:00Z") }, now), false);
  assert.equal(isSuspended({ suspendedUntil: null }, now), false);
  assert.equal(isSuspended({}, now), false);
  assert.equal(isSuspended({ suspendedUntil: "not a date" }, now), false);
});

test("suspension blocks everything except appeal/status paths", () => {
  assert.equal(suspensionBlocksPath("post.create"), true);
  assert.equal(suspensionBlocksPath("chat.sendMessage"), true);
  assert.equal(suspensionBlocksPath("admin.createAppeal"), false);
  assert.equal(suspensionBlocksPath("admin.myAppeals"), false);
  assert.equal(suspensionBlocksPath("admin.me"), false);
  assert.equal(suspensionBlocksPath("admin.dashboard"), true);
  assert.equal(suspensionBlocksPath(undefined), true);
});

test("activeUserCount dedupes users and respects the window", () => {
  const since = new Date("2026-12-14T00:00:00Z");
  const rows = [
    { userId: "a", at: new Date("2026-12-14T01:00:00Z") },
    { userId: "a", at: new Date("2026-12-14T02:00:00Z") },
    { userId: "b", at: new Date("2026-12-13T23:59:00Z") },
    { userId: "c", at: "2026-12-15T00:00:00Z" },
  ];
  assert.equal(activeUserCount(rows, since), 2);
  assert.equal(activeUserCount([], since), 0);
});

test("dauWauMau windows nest", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const rows = [
    { userId: "today", at: new Date("2026-12-15T00:00:00Z") },
    { userId: "week", at: new Date("2026-12-10T00:00:00Z") },
    { userId: "month", at: new Date("2026-11-20T00:00:00Z") },
    { userId: "old", at: new Date("2026-10-01T00:00:00Z") },
  ];
  assert.deepEqual(dauWauMau(rows, now), { dau: 1, wau: 2, mau: 3 });
});

test("weekStart is the UTC Monday", () => {
  // 2026-12-15 is a Tuesday; its Monday is 2026-12-14.
  assert.equal(weekStart(new Date("2026-12-15T23:59:00Z")).toISOString(), "2026-12-14T00:00:00.000Z");
  assert.equal(weekStart(new Date("2026-12-14T00:00:00Z")).toISOString(), "2026-12-14T00:00:00.000Z");
  // Sunday belongs to the week that started the previous Monday.
  assert.equal(weekStart(new Date("2026-12-20T12:00:00Z")).toISOString(), "2026-12-14T00:00:00.000Z");
});

test("cohortRetention: shares per week, future weeks null, empty cohorts zero", () => {
  const now = new Date("2026-12-15T12:00:00Z"); // week of Mon 2026-12-14
  const users = [
    { id: "a", createdAt: new Date("2026-12-01T10:00:00Z") }, // week 2026-11-30
    { id: "b", createdAt: new Date("2026-12-02T10:00:00Z") }, // week 2026-11-30
    { id: "c", createdAt: new Date("2026-12-14T09:00:00Z") }, // current week
    { id: "ancient", createdAt: new Date("2026-01-05T09:00:00Z") }, // outside window
  ];
  const activity = [
    { userId: "a", at: new Date("2026-12-01T11:00:00Z") }, // cohort week
    { userId: "a", at: new Date("2026-12-08T11:00:00Z") }, // +1 week
    { userId: "b", at: new Date("2026-12-15T08:00:00Z") }, // +2 weeks
    { userId: "c", at: new Date("2026-12-14T10:00:00Z") },
  ];
  const rows = cohortRetention(users, activity, now, 3);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { cohort: "2026-11-30", size: 2, retained: [0.5, 0.5, 0.5] });
  assert.deepEqual(rows[1], { cohort: "2026-12-07", size: 0, retained: [0, 0] });
  assert.deepEqual(rows[2], { cohort: "2026-12-14", size: 1, retained: [1] });
});

test("bucketByUtcDay fills gaps with zero, oldest first", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const buckets = bucketByUtcDay(
    [new Date("2026-12-15T01:00:00Z"), new Date("2026-12-15T02:00:00Z"), new Date("2026-12-13T02:00:00Z"), new Date("2026-11-01T02:00:00Z")],
    now,
    3,
  );
  assert.deepEqual(buckets, [
    { date: "2026-12-13", count: 1 },
    { date: "2026-12-14", count: 0 },
    { date: "2026-12-15", count: 2 },
  ]);
});

test("FlagCache caches within TTL, reloads after, invalidate forces reload", async () => {
  let clock = 0;
  const cache = new FlagCache(1000, () => clock);
  let loads = 0;
  const loader = async () => ({ enabled: ++loads > 1, value: loads });
  assert.deepEqual(await cache.get("x", loader), { enabled: false, value: 1 });
  clock = 500;
  assert.deepEqual(await cache.get("x", loader), { enabled: false, value: 1 });
  clock = 1500;
  assert.deepEqual(await cache.get("x", loader), { enabled: true, value: 2 });
  cache.set("x", { enabled: false, value: "manual" });
  assert.deepEqual(await cache.get("x", loader), { enabled: false, value: "manual" });
  cache.invalidate("x");
  assert.equal((await cache.get("x", loader)).value, 3);
});

test("FlagCache/getFlag fall back on missing row and loader failure", async () => {
  const cache = new FlagCache(1000, () => 0);
  assert.deepEqual(await cache.get("missing", async () => null), { enabled: false, value: null });
  assert.deepEqual(
    await cache.get("boom", async () => { throw new Error("no table"); }, { enabled: true, value: null }),
    { enabled: true, value: null },
  );
  const db = { featureFlag: { findUnique: async () => ({ enabled: true, value: { message: "hi" } }) } };
  assert.deepEqual(await getFlag(db, "maintenance"), { enabled: true, value: { message: "hi" } });
  const broken = { featureFlag: { findUnique: async () => { throw new Error("no table"); } } };
  assert.deepEqual(await getFlag(broken, "other-flag", true), { enabled: true, value: null });
});

test("maintenance routing: health, auth and admin tRPC stay up, rest blocked", () => {
  assert.equal(maintenanceAllowsPath("/health"), true);
  assert.equal(maintenanceAllowsPath("/"), true);
  assert.equal(maintenanceAllowsPath("/api/auth/sign-in/email"), true);
  assert.equal(maintenanceAllowsPath("/trpc/admin.me"), true);
  assert.equal(maintenanceAllowsPath("/trpc/admin.me,admin.dashboard"), true);
  // Regression: the monitoring tab is its own namespace; blocking it made
  // monitoring.overview 503 during maintenance while admin.* worked.
  assert.equal(maintenanceAllowsPath("/trpc/monitoring.overview"), true);
  assert.equal(maintenanceAllowsPath("/trpc/admin.dashboard,monitoring.overview"), true);
  assert.equal(maintenanceAllowsPath("/trpc/monitoring.overview,post.feed"), false);
  assert.equal(shouldBlockForMaintenance("/trpc/monitoring.overview", true), false);
  assert.equal(maintenanceAllowsPath("/trpc/post.feed"), false);
  assert.equal(maintenanceAllowsPath("/trpc/admin.me,post.feed"), false);
  assert.equal(maintenanceAllowsPath("/s/posts/abc"), false);
  assert.equal(shouldBlockForMaintenance("/trpc/post.feed", true), true);
  assert.equal(shouldBlockForMaintenance("/trpc/post.feed", false), false);
  assert.equal(shouldBlockForMaintenance("/health", true), false);
});

test("SuspensionCache caches, expires with the suspension, fails open", async () => {
  let clock = new Date("2026-12-15T12:00:00Z").getTime();
  const cache = new SuspensionCache(30_000, () => clock);
  let loads = 0;
  const loader = async () => { loads++; return new Date("2026-12-15T12:00:20Z"); };
  assert.equal((await cache.check("u1", loader))?.toISOString(), "2026-12-15T12:00:20.000Z");
  assert.equal((await cache.check("u1", loader))?.toISOString(), "2026-12-15T12:00:20.000Z");
  assert.equal(loads, 1);
  clock += 21_000; // suspension over, cache entry still fresh
  assert.equal(await cache.check("u1", loader), null);
  assert.equal(loads, 1);
  cache.invalidate("u1");
  await cache.check("u1", loader);
  assert.equal(loads, 2);

  const broken = new SuspensionCache(30_000, () => clock);
  assert.equal(await broken.check("u2", async () => { throw new Error("no column"); }), null);
  assert.equal(await broken.check("u3", async () => null), null);
});

test("writeAudit/writeErrorLog swallow DB failures", async () => {
  const ok: unknown[] = [];
  const db = { adminAuditLog: { create: async (args: unknown) => { ok.push(args); } } };
  await writeAudit(db, { actorId: "a", action: "user.suspend", targetType: "user", targetId: "u" });
  assert.equal(ok.length, 1);
  const brokenAudit = { adminAuditLog: { create: async () => { throw new Error("no table"); } } };
  await writeAudit(brokenAudit, { actorId: "a", action: "x", targetType: "user" }); // must not throw
  const brokenErrors = { errorLog: { create: async () => { throw new Error("no table"); } } };
  await writeErrorLog(brokenErrors, { source: "trpc", message: "boom" }); // must not throw
});
