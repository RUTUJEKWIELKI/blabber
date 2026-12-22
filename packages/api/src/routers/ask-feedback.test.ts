import assert from "node:assert/strict";
import { test } from "node:test";

import { notificationFixture } from "../../test/notification-fixture";
import { isAskQuestion } from "../lib/ask-feedback";
import { socialRouter } from "./social";

function setup() {
  const { db: policy, posts, metadata, blocks } = notificationFixture(["question", "answer"]);
  const question = posts[0]!, answer = posts[1]!;
  question.content = "#Ask What helps? ||redact me||";
  Object.assign(question, { createdAt: new Date(), author: { name: "Writer", isPrivate: false } });
  answer.parentId = question.id;
  answer.authorId = metadata[1]!.authorId = "helper";
  const muted: { threadKey: string }[] = [];
  const tx = { ...policy, threadMute: { findMany: async () => muted } };
  const db = { ...tx, $transaction: (fn: (value: typeof tx) => unknown) => fn(tx) };
  const caller = (id: string) => socialRouter.createCaller({ db, session: { user: { username: "fixture_user", id } } } as never);
  const respond = async () => (await caller("reader").askFeedback({ mode: "respond" })).items;
  const mine = async () => (await caller("writer").askFeedback({ mode: "mine" })).items;
  return { question, answer, muted, blocks, metadata, respond, mine, caller };
}

test("only the top-level template requests feedback", () => {
  for (const content of ["#Ask", "#Ask   ", "See #Ask more", "#Asking why?", "#ask_me", "#Ask?"]) {
    assert.equal(isAskQuestion({ content, parentId: null }), false);
  }
  assert.equal(isAskQuestion({ content: "#ASK\nWhy?", parentId: null }), true);
  assert.equal(isAskQuestion({ content: "#Ask Why?", parentId: "other" }), false);
});

test("questions with replies are still open; spoiler text and extra metadata never reach previews", async () => {
  const { respond, mine, caller } = setup();
  const results = await respond();
  assert.equal(results.length, 1);
  assert.equal(results[0]?.id, "question");
  assert.doesNotMatch(JSON.stringify(results), /redact me|bestReplyId|friendsListId|authorId/);
  assert.equal((await mine()).length, 1);
  assert.deepEqual((await caller("reader").askFeedback({ mode: "mine" })).items, []);
  assert.deepEqual((await caller("writer").askFeedback({ mode: "respond" })).items, []);
});

test("discovery cannot advertise closed, restricted or hidden posts", async () => {
  for (const changes of [
    { discussionClosed: true }, { replyPolicy: "nobody" }, { replyPolicy: "friends" },
    { replyPolicy: "following" }, { visibility: "onlyMe" }, { visibility: "friends" },
    { spoiler: true }, { contentWarning: "Warning" }, { kind: "thread" },
    { authorId: "mismatch" }, { bestReplyId: "answer" }, { bestReplyId: "missing" },
  ]) {
    const { metadata, respond } = setup();
    Object.assign(metadata[0]!, changes);
    assert.deepEqual(await respond(), [], JSON.stringify(changes));
  }
  const { metadata, respond } = setup();
  metadata.shift();
  assert.deepEqual(await respond(), []);
});

test("live exclusions, thread mutes, scheduling and account privacy override the prefix", async () => {
  const { muted, blocks, question, respond } = setup();
  muted.push({ threadKey: "question" });
  assert.deepEqual(await respond(), []);
  muted.pop();
  blocks.push({ blockerId: "writer", blockedId: "reader" });
  assert.deepEqual(await respond(), []);
  blocks.pop();
  question.scheduledAt = new Date(0);
  assert.deepEqual(await respond(), []);
  question.scheduledAt = null;
  question.author.isPrivate = true;
  assert.deepEqual(await respond(), []);
  question.author.isPrivate = false;
  question.deletedAt = new Date();
  assert.deepEqual(await respond(), []);
});

test("a removed selected reply stays out of discovery while the owner can clear the stale mark", async () => {
  const { metadata, answer, respond, mine } = setup();
  Object.assign(metadata[0]!, { bestReplyId: "answer" });
  answer.deletedAt = new Date();
  assert.deepEqual(await respond(), []);
  const rows = await mine();
  assert.equal(rows[0]?.staleSelection, true);
  assert.doesNotMatch(JSON.stringify(rows), /answer|helper/);
});
