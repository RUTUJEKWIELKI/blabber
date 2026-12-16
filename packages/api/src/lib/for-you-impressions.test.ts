import assert from "node:assert/strict";
import test from "node:test";

import { createOfflineImpressionLedger } from "./for-you-impressions";

const day = 86_400_000;
const eligible = {
  viewerId: "viewer", viewerKind: "human", postId: "post", postAuthorId: "author", postProvenance: "human",
  explicitPublic: true, currentlyReadable: true, servedPosition: 21,
} as const;
const visible = { foreground: true, visibleFraction: 0.5, visibleMs: 1_000 };

test("counts a human public impression once per viewer and post within an UTC day", () => {
  const ledger = createOfflineImpressionLedger(new Uint8Array(32));
  assert.equal(ledger.record(eligible, visible, 100), true);
  assert.equal(ledger.record({ ...eligible, servedPosition: 0 }, visible, 200), false);
  assert.equal(ledger.record({ ...eligible, viewerId: "other" }, visible, 300), true);
  assert.equal(ledger.record(eligible, visible, day + 100), true);
  assert.deepEqual(ledger.counts(day + 100), [0, 3, 0, 0, 0, 0, 0, 0]);
  assert.equal(ledger.counts(7 * day + 100)[1], 2);
  assert.equal(ledger.counts(8 * day + 100)[1], 0);
  assert.deepEqual(ledger.counts(100), Array(8).fill(0));
});

test("rejects private, unreadable, self, bot, unknown and non-qualifying views", () => {
  const ledger = createOfflineImpressionLedger(new Uint8Array(32));
  for (const overrides of [
    { viewerKind: "bot" }, { viewerKind: "unknown" }, { postProvenance: "bot" }, { postProvenance: "unknown" },
    { explicitPublic: false }, { currentlyReadable: false }, { postAuthorId: "viewer" }, { servedPosition: 160 },
  ] as const) assert.equal(ledger.record({ ...eligible, ...overrides }, visible, 200), false);
  for (const overrides of [{ foreground: false }, { visibleMs: 999 }, { visibleFraction: 0.49 }, { visibleMs: Infinity }]) {
    assert.equal(ledger.record(eligible, { ...visible, ...overrides }, 300), false);
  }
  assert.deepEqual(ledger.counts(400), Array(8).fill(0));
});
