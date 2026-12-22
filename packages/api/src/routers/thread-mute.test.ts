import assert from "node:assert/strict";
import { test } from "node:test";

import { notificationFixture } from "../../test/notification-fixture";
import { t } from "../index";
import { notify, authorizedNotificationHistory } from "../lib/notifications";
import { beta5Router } from "./beta5";
import { notificationRouter } from "./notification";

function discussion() {
  const { db: policy, posts, metadata, blocks } = notificationFixture(["root", "part", "reply", "other"]);
  Object.assign(metadata[1]!, { threadId: "root" });
  posts[2]!.parentId = "part";
  const now = new Date();
  const keys = new Set<string>();
  const row = (id: string, type: string, postId: string | null) => ({
    id, type, postId, recipientId: "reader", actorId: "writer",
    actor: { id: "writer", name: "Writer", username: "writer", image: null },
    createdAt: now, readAt: null,
  });
  const rows = [
    row("n1", "LIKE", "root"), row("n2", "REPOST", "part"), row("n3", "REPLY", "reply"),
    row("n4", "MENTION", "other"), row("n5", "FOLLOW", null),
  ];
  const created: string[] = [];
  const db = {
    ...policy,
    notification: {
      findMany: async () => rows,
      createMany: async ({ data }: any) => created.push(...data.map((r: any) => r.recipientId)),
    },
    threadMute: {
      findMany: async ({ where }: any) => where.userId === "reader" ? [...keys]
        .filter(key => !where.threadKey || where.threadKey.in.includes(key))
        .map(threadKey => ({ threadKey, createdAt: now })) : [],
      upsert: async ({ create }: any) => {
        assert.equal(create.userId, "reader");
        keys.add(create.threadKey);
      },
      deleteMany: async ({ where }: any) => {
        assert.equal(where.userId, "reader");
        for (const id of where.threadKey.in) keys.delete(id);
      },
    },
    notificationSnooze: { findMany: async () => [] },
    notificationPref: { findUnique: async () => null },
    notificationDigest: {
      findFirst: async () => ({ id: "digest", periodStart: new Date(0), periodEnd: now, createdAt: now }),
    },
    searchAlert: { findMany: async () => [] },
  };
  const ctx = { db, session: { user: { username: "fixture_user", id: "reader" } } } as never;
  return { db, keys, metadata, blocks, rows, created,
    center: t.createCallerFactory(beta5Router)(ctx),
    inbox: t.createCallerFactory(notificationRouter)(ctx),
  };
}

test("thread mute resolves an authorized series root through a reply and hides only that discussion", async () => {
  const { keys, db, rows, center, inbox } = discussion();
  assert.deepEqual(await center.notifThreadState({ postId: "reply" }), { muted: false });
  assert.deepEqual(await center.notifMuteThread({ threadKey: "reply", muted: true }), { threadKey: "root", muted: true });
  assert.deepEqual([...keys], ["root"]);
  assert.deepEqual(await center.notifThreadState({ postId: "part" }), { muted: true });
  assert.deepEqual(await center.notifThreadState({ postId: "other" }), { muted: false });
  assert.deepEqual((await inbox.list({ limit: 20 })).items.map(r => r.id), ["n4", "n5"]);
  assert.deepEqual(await inbox.unreadCount(), { count: 2 });
  await assert.rejects(inbox.markRead({ id: "n3" }), { code: "NOT_FOUND" });
  const state = await center.notifCenter();
  assert.equal(state.digest?.summary.total, 2);
  assert.deepEqual(state.muted.map(r => [r.id, r.threadKey]), [["n1", "root"], ["n2", "root"], ["n3", "root"]]);
  assert.deepEqual((await authorizedNotificationHistory(db as never, "reader", rows)), rows);
  assert.equal(JSON.stringify(state).includes("threadKeys"), false);
});

test("muted activity is not enqueued and unmute does not replay skipped notifications", async () => {
  const { keys, center, db, created } = discussion();
  keys.add("part"); // Old Beta 5 stored the direct parent instead of the series root.
  const send = () => notify(db as never, {
    type: "MENTION", actorId: "writer", postId: "reply", recipientIds: ["reader", "other"],
  });
  assert.deepEqual(await center.notifThreadState({ postId: "reply" }), { muted: true });
  await send();
  assert.deepEqual(created, ["other"]);
  await center.notifMuteThread({ threadKey: "reply", muted: false });
  assert.deepEqual([...keys], []);
  assert.deepEqual(created, ["other"]);
  await send();
  assert.deepEqual(created, ["other", "reader", "other"]);
  db.threadMute.findMany = async () => { throw new Error("Unavailable"); };
  await send();
  assert.equal(created.length, 3, "missing mute policy must not authorize delivery");
});

test("muted history, thread state and updates never expose blocked or unavailable roots", async () => {
  const { keys, blocks, metadata, center } = discussion();
  keys.add("root");
  blocks.push({ blockerId: "writer", blockedId: "reader" });
  assert.equal(await center.notifThreadState({ postId: "reply" }), null);
  const state = await center.notifCenter();
  assert.deepEqual(state.mutedThreads, []);
  assert.deepEqual(state.muted, []);
  await assert.rejects(center.notifMuteThread({ threadKey: "reply", muted: false }), { code: "NOT_FOUND" });
  blocks.length = 0;
  metadata[0]!.visibility = "onlyMe";
  assert.equal(await center.notifThreadState({ postId: "reply" }), null);
  assert.equal(await center.notifThreadState({ postId: "missing" }), null);
  await assert.rejects(center.notifMuteThread({ threadKey: "part", muted: true }), { code: "NOT_FOUND" });
  assert.deepEqual([...keys], ["root"]);
});
