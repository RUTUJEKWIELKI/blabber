import assert from "node:assert/strict";
import { test } from "node:test";

import { uploadRouter } from "./upload";

type Job = {
  id: string; type: string; payload: { key: string }; dedupeKey: string;
  status: string; attempts: number; runAt: Date; finishedAt: Date | null;
};

function fixture() {
  const jobs: Job[] = [];
  let seq = 0;
  const db = {
    user: {
      // Suspension check in protectedProcedure.
      findUnique: async () => ({ suspendedUntil: null }),
    },
    job: {
      findUnique: async ({ where }: { where: { dedupeKey: string } }) =>
        jobs.find((job) => job.dedupeKey === where.dedupeKey) ?? null,
      upsert: async ({ where, create }: { where: { dedupeKey: string }; create: Omit<Job, "id" | "status" | "attempts" | "finishedAt"> }) => {
        const existing = jobs.find((job) => job.dedupeKey === where.dedupeKey);
        if (existing) return existing;
        const job: Job = {
          ...create, id: `job-${++seq}`, status: "pending", attempts: 0, finishedAt: null,
        };
        jobs.push(job);
        return job;
      },
      updateMany: async ({ where, data }: {
        where: { id: string; status: { in: string[] } };
        data: Partial<Job>;
      }) => {
        const job = jobs.find((row) => row.id === where.id && where.status.in.includes(row.status));
        if (!job) return { count: 0 };
        Object.assign(job, data);
        return { count: 1 };
      },
    },
  };
  const caller = (id: string | null) => uploadRouter.createCaller({
    db,
    session: id ? { user: { id, username: "fixture_user" } } : null,
  } as never);
  return { caller, jobs };
}

const ownKey = "uploads/owner1/123e4567-e89b-12d3-a456-426614174000.png";

test("the owner can queue cleanup of an abandoned upload, idempotently", async () => {
  const { caller, jobs } = fixture();
  const api = caller("owner1");
  assert.deepEqual(await api.deleteUpload({ key: ownKey }), { queued: true });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.type, "s3-delete");
  assert.equal(jobs[0]?.payload.key, ownKey);
  // A repeat call while the job is pending does not duplicate it.
  assert.deepEqual(await api.deleteUpload({ key: ownKey }), { queued: true });
  assert.equal(jobs.length, 1);
  // After the job finished (e.g. it kept the object because content
  // still referenced it), asking again re-queues instead of no-oping.
  jobs[0]!.status = "done";
  jobs[0]!.attempts = 1;
  jobs[0]!.finishedAt = new Date();
  assert.deepEqual(await api.deleteUpload({ key: ownKey }), { queued: true });
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]?.status, "pending");
  assert.equal(jobs[0]?.attempts, 0);
});

test("foreign, unsafe and external keys are indistinguishable NOT_FOUNDs", async () => {
  const { caller, jobs } = fixture();
  const api = caller("owner1");
  for (const key of [
    "uploads/someone-else/123e4567-e89b-12d3-a456-426614174000.png",
    "private/uploads/someone-else/123e4567-e89b-12d3-a456-426614174000.png",
    "../uploads/owner1/secret.png",
    "uploads/owner1/../../etc/passwd",
    "https://cdn.example.com/uploads/owner1/123e4567-e89b-12d3-a456-426614174000.png",
    "avatars/owner1.png",
  ]) {
    await assert.rejects(api.deleteUpload({ key }), { code: "NOT_FOUND" });
  }
  assert.equal(jobs.length, 0);
});

test("cleanup requires a session", async () => {
  const { caller, jobs } = fixture();
  await assert.rejects(caller(null).deleteUpload({ key: ownKey }), { code: "UNAUTHORIZED" });
  assert.equal(jobs.length, 0);
});
