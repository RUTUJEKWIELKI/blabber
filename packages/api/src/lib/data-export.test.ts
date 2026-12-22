import assert from "node:assert/strict";
import { test } from "node:test";

import { buildDataExport, runDataExport } from "./data-export";
import { STEP_UP_REQUIRED_MESSAGE } from "./step-up";

function model(rows: any[], total = rows.length) {
  return {
    findMany: async ({ take }: { take: number }) => rows.slice(0, take),
    count: async () => total,
  };
}

function fixtureDb() {
  const audits: any[] = [];
  const jobs: any[] = [];
  const db: any = {
    user: {
      findUnique: async () => ({
        id: "me", name: "Me", email: "me@example.test", username: "me",
        image: "https://cdn.example.test/avatar.png", twoFactorEnabled: true,
      }),
    },
    accountState: { findUnique: async () => null },
    post: model([{ id: "p1", content: "hello", parentId: null, quotedPostId: null, imageUrl: null }]),
    bookmark: model([]),
    like: model([]),
    notification: model([]),
    message: model(
      [{ id: "m1", conversationId: "c1", content: "hi", mediaUrl: null }],
      99_999,
    ),
    pushSubscription: { count: async () => 2 },
    askQuestion: model([
      {
        id: "q1", askerId: "someone", recipientId: "me", question: "?",
        isAnonymous: true, status: "answered", answer: "yes",
      },
      {
        id: "q2", askerId: "me", recipientId: "other", question: "?",
        isAnonymous: true, status: "pending", answer: null,
      },
    ]),
    adminAuditLog: { create: async ({ data }: any) => audits.push(data) },
    job: {
      create: async ({ data }: any) => {
        jobs.push(data);
        return data;
      },
      findFirst: async () => null,
    },
  };
  return { db, audits, jobs };
}

test("manifest signals truncation, unavailable and redacted domains", async () => {
  const { db } = fixtureDb();
  const archive = await buildDataExport(db, "me");
  const byDomain = new Map(archive.manifest.domains.map((entry) => [entry.domain, entry]));

  const messages = byDomain.get("messages")!;
  assert.equal(messages.total, 99_999);
  assert.equal(messages.exported, 1);
  assert.equal(messages.truncated, true);
  assert.equal(messages.status, "truncated");
  assert.ok(messages.cap >= 5_000);

  // Domains whose model is absent degrade to unavailable, not a crash.
  assert.equal(byDomain.get("journalEntries")?.status, "unavailable");
  assert.equal(archive.manifest.complete, false);

  const push = byDomain.get("pushSubscriptions")!;
  assert.equal(push.status, "redacted");
  assert.equal(push.total, 2);
  assert.deepEqual(archive.pushSubscriptions, { count: 2 });

  assert.ok(archive.manifest.omitted.some((entry) => entry.domain === "credentials"));
  assert.equal((archive.twoFactor as any).enabled, true);
  assert.deepEqual(archive.mediaManifest, [
    { url: "https://cdn.example.test/avatar.png", kind: "avatar" },
  ]);
});

test("anonymous askers stay anonymous in the recipient export", async () => {
  const { db } = fixtureDb();
  const archive = await buildDataExport(db, "me");
  const questions = archive.askQuestions as any[];
  assert.equal(questions[0].askerId, null);
  assert.equal(questions[1].askerId, "me");
});

test("runDataExport requires step-up, audits and emails the account", async () => {
  const { db, audits, jobs } = fixtureDb();
  const stale = {
    db,
    ip: "203.0.113.9",
    session: {
      user: { id: "me", email: "me@example.test" },
      session: { id: "s1", createdAt: new Date(Date.now() - 60 * 60_000) },
    },
  };
  await assert.rejects(runDataExport(stale as never), {
    code: "FORBIDDEN",
    message: STEP_UP_REQUIRED_MESSAGE,
  });
  assert.deepEqual(audits, []);
  assert.deepEqual(jobs, []);

  const fresh = {
    ...stale,
    session: {
      user: { id: "me", email: "me@example.test" },
      session: { id: "s1", createdAt: new Date() },
    },
  };
  const archive = await runDataExport(fresh as never);
  assert.equal(archive.manifest.complete, false);
  assert.equal(audits.length, 1);
  assert.equal((audits[0] as any).action, "account.export");
  assert.ok((audits[0] as any).details.truncatedOrUnavailable.includes("messages"));
  assert.equal(jobs.length, 1);
  assert.equal((jobs[0] as any).type, "email");
  assert.equal((jobs[0] as any).payload.kind, "data-export");
  assert.equal((jobs[0] as any).payload.to, "me@example.test");
});

test("export rate limit applies to HTTP contexts", async () => {
  const { db } = fixtureDb();
  const ctx = {
    db,
    ip: "203.0.113.10",
    session: {
      user: { id: "rate-limited-user", email: "rl@example.test" },
      session: { id: "s-rl", createdAt: new Date() },
    },
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    await runDataExport(ctx as never);
  }
  await assert.rejects(runDataExport(ctx as never), {
    code: "TOO_MANY_REQUESTS",
  });
});
