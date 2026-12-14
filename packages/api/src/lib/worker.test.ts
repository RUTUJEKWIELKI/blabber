import assert from "node:assert/strict";
import { test } from "node:test";

import { publishDuePosts, runJobsOnce } from "./worker";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/worker.test.ts
// Fake in-memory db: only the delegates the tested paths touch.

const now = new Date("2026-12-15T12:00:00Z");
const silent = () => undefined;

function fakeJobDb(jobs: Record<string, unknown>[]) {
  return {
    job: {
      findMany: async () => jobs.filter((job) => job.status === "pending").map((job) => ({ ...job })),
      updateMany: async ({ where, data }: never) => {
        const job = jobs.find((row) => row.id === (where as { id: string }).id);
        if (!job || job.status !== "pending") return { count: 0 };
        Object.assign(job, data, { attempts: (job.attempts as number) + 1 });
        return { count: 1 };
      },
      update: async ({ where, data }: never) => {
        const job = jobs.find((row) => row.id === (where as { id: string }).id)!;
        Object.assign(job, data);
        return job;
      },
    },
    // cleanup-expired handler delegates
    message: { findMany: async () => [] },
    story: { deleteMany: async () => ({ count: 0 }) },
    note: { deleteMany: async () => ({ count: 0 }) },
  };
}

test("runJobsOnce claims, runs and completes a job", async () => {
  const jobs: Record<string, unknown>[] = [
    {
      id: "j1",
      type: "cleanup-expired",
      payload: {},
      status: "pending",
      attempts: 0,
      maxAttempts: 5,
      runAt: now,
    },
  ];
  const result = await runJobsOnce(fakeJobDb(jobs), { now, log: silent });
  assert.deepEqual(result, { claimed: 1, done: 1, retried: 0, failed: 0 });
  assert.equal(jobs[0]!.status, "done");
  assert.equal(jobs[0]!.attempts, 1);
});

test("unknown job type retries with backoff, then fails at maxAttempts", async () => {
  const jobs: Record<string, unknown>[] = [
    {
      id: "j1",
      type: "nope",
      payload: {},
      status: "pending",
      attempts: 0,
      maxAttempts: 2,
      runAt: now,
    },
  ];
  const db = fakeJobDb(jobs);
  const first = await runJobsOnce(db, { now, log: silent });
  assert.equal(first.retried, 1);
  assert.equal(jobs[0]!.status, "pending");
  assert.ok((jobs[0]!.runAt as Date).getTime() > now.getTime());
  jobs[0]!.status = "pending";
  const second = await runJobsOnce(db, { now, log: silent });
  assert.equal(second.failed, 1);
  assert.equal(jobs[0]!.status, "failed");
});

test("publishDuePosts claims atomically and only publishes winners", async () => {
  const posts = [
    { id: "p1", authorId: "a1", scheduledAt: new Date("2026-12-15T11:00:00Z") },
    { id: "p2", authorId: "a1", scheduledAt: new Date("2026-12-15T11:00:00Z") },
  ];
  const db = {
    post: {
      findMany: async () => posts,
      // p2 was already claimed by another instance.
      updateMany: async ({ where }: never) => ({
        count: (where as { id: string }).id === "p1" ? 1 : 0,
      }),
    },
    follow: { findMany: async () => [{ followerId: "f1" }] },
  };
  assert.equal(await publishDuePosts(db, now, silent), 1);
});
