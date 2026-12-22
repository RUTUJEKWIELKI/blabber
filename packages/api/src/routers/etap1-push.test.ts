import assert from "node:assert/strict";
import { test } from "node:test";

import { initRealtimeRedis } from "../lib/realtime";
import { etap1Router } from "./etap1";

initRealtimeRedis({});

process.env.VAPID_PUBLIC_KEY = "test-public";
process.env.VAPID_PRIVATE_KEY = "test-private";
process.env.VAPID_SUBJECT = "mailto:test@example.com";

type Row = { userId: string; endpoint: string; p256dh: string; auth: string; userAgent: string | null };

function fixture(rows: Row[] = [], userId = "self") {
  const jobs: unknown[] = [];
  const db = {
    user: { findUnique: async () => ({ suspendedUntil: null }) },
    pushSubscription: {
      updateMany: async ({ where, data }: { where: { endpoint: string; userId: string }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.endpoint === where.endpoint && r.userId === where.userId);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
      create: async ({ data }: { data: Row }) => {
        if (rows.some((r) => r.endpoint === data.endpoint)) {
          throw Object.assign(new Error("unique"), { code: "P2002" });
        }
        rows.push({ ...data });
        return data;
      },
    },
    job: {
      create: async ({ data }: { data: unknown }) => {
        jobs.push(data);
        return data;
      },
      upsert: async ({ create }: { create: unknown }) => {
        jobs.push(create);
        return create;
      },
    },
  };
  const api = etap1Router.createCaller({
    db,
    session: { user: { username: "fixture_user", id: userId } },
  } as never);
  return { api, rows, jobs };
}

const input = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: { p256dh: "p256dh-key", auth: "auth-secret" },
};

test("pushSubscribe refuses non-provider endpoints", async () => {
  const { api, rows } = fixture();
  await assert.rejects(
    api.pushSubscribe({ ...input, endpoint: "https://169.254.169.254/latest/meta-data" }),
    { code: "BAD_REQUEST", message: "Invalid push endpoint" },
  );
  assert.deepEqual(rows, []);
});

test("pushSubscribe creates, then refreshes only my own subscription", async () => {
  const { api, rows } = fixture();
  assert.deepEqual(await api.pushSubscribe(input), { subscribed: true });
  assert.equal(rows[0]?.userId, "self");
  await api.pushSubscribe({ ...input, keys: { p256dh: "rotated", auth: "rotated" } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.p256dh, "rotated");
});

test("pushSubscribe cannot take over another user's endpoint", async () => {
  const victim: Row = {
    userId: "victim",
    endpoint: input.endpoint,
    p256dh: "victim-key",
    auth: "victim-auth",
    userAgent: null,
  };
  const { api, rows } = fixture([{ ...victim }]);
  await assert.rejects(api.pushSubscribe(input), {
    code: "BAD_REQUEST",
    message: "Invalid push endpoint",
  });
  assert.deepEqual(rows, [victim]);
});

test("pushTest is rate limited per user", async () => {
  const { api, jobs } = fixture([], `push-test-${Date.now()}`);
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(await api.pushTest(), { configured: true, queued: true });
  }
  await assert.rejects(api.pushTest(), { code: "TOO_MANY_REQUESTS" });
  assert.equal(jobs.length, 5);
});
