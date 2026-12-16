import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { publicationAttempt, publishReceipt } from "./publish-receipt";

test("receipts bind canonical validated payloads and store neither the submit key nor the body", () => {
  const authorId = "writer";
  const attempt = { authorId, key: randomUUID() };
  const input = {
    content: "Synthetic body", attempt, meta: { visibility: "public", gallery: ["a", "b"] },
  };
  const receipt = publishReceipt(authorId, input);
  assert.ok(receipt);
  assert.equal(JSON.stringify(receipt).includes(attempt.key), false);
  assert.equal(JSON.stringify(receipt).includes(input.content), false);
  assert.equal(publishReceipt(authorId, {}), null);
  const reordered = {
    attempt, meta: { gallery: ["a", "b"], visibility: "public" }, content: input.content, parentId: null,
  };
  assert.deepEqual(publishReceipt(authorId, reordered), receipt);
  for (const changed of [
    { ...input, meta: { ...input.meta, gallery: ["b", "a"] } },
    { ...input, meta: { ...input.meta, visibility: "onlyMe" } },
    { ...input, imageAlt: "Sample" }, { ...input, content: "Another body" },
  ]) {
    const next = publishReceipt(authorId, changed);
    assert.equal(next?.keyHash, receipt.keyHash);
    assert.notEqual(next?.payloadHash, receipt.payloadHash);
  }
  const differentAttempt = { ...input, attempt: { authorId, key: randomUUID() } };
  assert.notEqual(publishReceipt(authorId, differentAttempt)?.keyHash, receipt.keyHash);
});

test("rejects foreign, malformed and unsupported attempts before writes", () => {
  const attempt = { authorId: "writer", key: randomUUID() };
  assert.equal(publicationAttempt.safeParse({ ...attempt, key: "invalid" }).success, false);
  assert.equal(publicationAttempt.safeParse({ ...attempt, extra: true }).success, false);
  assert.throws(() => publishReceipt("other", { attempt }), { code: "FORBIDDEN" });
  for (const context of [{ parentId: "p" }, { quotedPostId: "q" }, { scheduledAt: "2099-01-01" }]) {
    assert.throws(() => publishReceipt("writer", { ...context, attempt }), { code: "BAD_REQUEST" });
  }
});
