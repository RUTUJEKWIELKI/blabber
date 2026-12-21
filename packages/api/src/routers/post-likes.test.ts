import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { notificationFixture } from "../../test/notification-fixture";
import { interactionWhere } from "../lib/post-cards";
import { postRouter } from "./post";

function fixture(options: {
  existing?: boolean;
  muted?: boolean;
  countError?: Error;
  deliver?: () => Promise<void>;
} = {}) {
  const { db: policy, posts } = notificationFixture();
  const events: string[] = [];
  const db = {
    ...policy,
    post: { ...policy.post, findUnique: async () => posts[0] },
    threadMute: { findMany: async () => options.muted ? [{ threadKey: "p1" }] : [] },
    like: {
      findUnique: async () => options.existing ? { postId: "p1" } : null,
      create: async () => { await Promise.resolve(); events.push("created"); },
      deleteMany: async () => { events.push("deleted"); },
      count: async ({ where }: { where: unknown }) => {
        events.push("count");
        assert.deepEqual(where, { postId: "p1", ...interactionWhere("reader") });
        if (options.countError) throw options.countError;
        return options.existing ? 0 : 1;
      },
    },
    notification: {
      createMany: async ({ data }: { data: unknown }) => {
        events.push("delivery");
        assert.deepEqual(data, [{ postId: "p1", type: "LIKE", actorId: "reader", recipientId: "writer" }]);
        await options.deliver?.();
      },
    },
  };
  const api = postRouter.createCaller({ db, session: { user: { username: "fixture_user", id: "reader" } } } as never);
  return { events, toggle: () => api.toggleLike({ id: "p1" }) };
}

test("counting overlaps LIKE delivery after creation, but even a failed count waits for delivery", async () => {
  for (const countError of [undefined, new Error("Count unavailable")]) {
    const gate = Promise.withResolvers<void>();
    const { events, toggle } = fixture({ countError, deliver: () => gate.promise });
    const pending = toggle().finally(() => events.push("returned"));
    const checked = countError
      ? assert.rejects(pending, /Count unavailable/)
      : pending.then(result => assert.deepEqual(result, { liked: true, likeCount: 1 }));
    try {
      await setImmediate(); // All fixture reads finish; only delivery is still pending.
      assert.equal(events[0], "created");
      assert.deepEqual(events.slice(1).sort(), ["count", "delivery"]);
    } finally {
      gate.resolve();
      await checked;
    }
  }
});

test("unlikes and muted threads still return the filtered count without notifying", async () => {
  const unlike = fixture({ existing: true });
  assert.deepEqual(await unlike.toggle(), { liked: false, likeCount: 0 });
  assert.deepEqual(unlike.events, ["deleted", "count"]);
  const muted = fixture({ muted: true });
  assert.deepEqual(await muted.toggle(), { liked: true, likeCount: 1 });
  assert.deepEqual(muted.events, ["created", "count"]);
});

test("a delivery error is not swallowed unless it is a duplicate", async () => {
  const failed = fixture({ deliver: async () => { throw new Error("Delivery unavailable"); } });
  await assert.rejects(failed.toggle(), /Delivery unavailable/);
  const duplicate = fixture({ deliver: async () => { throw { code: "P2002" }; } });
  assert.deepEqual(await duplicate.toggle(), { liked: true, likeCount: 1 });
});
