import assert from "node:assert/strict";
import { test } from "node:test";

import {
  isJobClaimable,
  jobBackoffMs,
  jobFailureOutcome,
  selectClaimableJobs,
  selectDueScheduledMessages,
  selectDueScheduledPosts,
  selectExpiredMessages,
  type JobRow,
} from "./jobs";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/jobs.test.ts

const now = new Date("2026-12-15T12:00:00Z");
const job = (patch: Partial<JobRow>): JobRow => ({
  id: "j1",
  type: "cleanup-expired",
  status: "pending",
  attempts: 0,
  maxAttempts: 5,
  runAt: new Date("2026-12-15T11:59:00Z"),
  ...patch,
});

test("pending due jobs are claimable, future/done/failed are not", () => {
  assert.equal(isJobClaimable(job({}), now), true);
  assert.equal(isJobClaimable(job({ runAt: new Date("2026-12-15T12:01:00Z") }), now), false);
  assert.equal(isJobClaimable(job({ status: "done" }), now), false);
  assert.equal(isJobClaimable(job({ status: "failed" }), now), false);
  assert.equal(isJobClaimable(job({ attempts: 5 }), now), false);
});

test("running jobs are claimable only with a stale lock", () => {
  assert.equal(
    isJobClaimable(job({ status: "running", lockedAt: new Date("2026-12-15T11:59:00Z") }), now),
    false,
  );
  assert.equal(
    isJobClaimable(job({ status: "running", lockedAt: new Date("2026-12-15T11:50:00Z") }), now),
    true,
  );
  assert.equal(isJobClaimable(job({ status: "running", lockedAt: null }), now), true);
});

test("selectClaimableJobs sorts by runAt and caps", () => {
  const rows = [
    job({ id: "b", runAt: new Date("2026-12-15T11:58:00Z") }),
    job({ id: "a", runAt: new Date("2026-12-15T11:57:00Z") }),
    job({ id: "future", runAt: new Date("2026-12-15T13:00:00Z") }),
  ];
  assert.deepEqual(
    selectClaimableJobs(rows, now, 1).map((row) => row.id),
    ["a"],
  );
  assert.deepEqual(
    selectClaimableJobs(rows, now).map((row) => row.id),
    ["a", "b"],
  );
});

test("backoff doubles from 30s and caps at 30m", () => {
  assert.equal(jobBackoffMs(1), 30_000);
  assert.equal(jobBackoffMs(2), 60_000);
  assert.equal(jobBackoffMs(3), 120_000);
  assert.equal(jobBackoffMs(20), 30 * 60_000);
});

test("failure outcome retries until maxAttempts, then fails", () => {
  const retry = jobFailureOutcome({ attempts: 0, maxAttempts: 5 }, new Error("boom"), now);
  assert.equal(retry.status, "pending");
  if (retry.status === "pending") {
    assert.equal(retry.runAt.toISOString(), "2026-12-15T12:00:30.000Z");
    assert.equal(retry.lastError, "boom");
  }
  const giveUp = jobFailureOutcome({ attempts: 4, maxAttempts: 5 }, "nope", now);
  assert.equal(giveUp.status, "failed");
});

test("due scheduled messages exclude published, deleted and future", () => {
  const rows = [
    { id: "due", scheduledAt: "2026-12-15T11:00:00Z" },
    { id: "future", scheduledAt: "2026-12-15T13:00:00Z" },
    { id: "published", scheduledAt: "2026-12-15T11:00:00Z", publishedAt: "2026-12-15T11:00:01Z" },
    { id: "deleted", scheduledAt: "2026-12-15T11:00:00Z", deletedAt: "2026-12-15T11:30:00Z" },
    { id: "plain", scheduledAt: null },
  ];
  assert.deepEqual(
    selectDueScheduledMessages(rows, now).map((row) => row.id),
    ["due"],
  );
});

test("due scheduled posts and expired messages", () => {
  assert.deepEqual(
    selectDueScheduledPosts(
      [{ id: "a", scheduledAt: "2026-12-15T11:00:00Z" }, { id: "b", scheduledAt: null }],
      now,
    ).map((row) => row.id),
    ["a"],
  );
  assert.deepEqual(
    selectExpiredMessages(
      [
        { id: "later", expiresAt: "2026-12-15T11:30:00Z" },
        { id: "earlier", expiresAt: "2026-12-15T10:00:00Z" },
        { id: "alive", expiresAt: "2026-12-15T13:00:00Z" },
      ],
      now,
    ).map((row) => row.id),
    ["earlier", "later"],
  );
});
