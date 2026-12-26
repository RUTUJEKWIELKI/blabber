import { describe, expect, it } from "vitest";
import {
  CUTOVER_APPROVAL_MS,
  ASYNC_CUTOVER_APPROVAL_MS,
  CutoverLedger,
  type CutoverRecord,
  type CutoverStore,
} from "./native-cutover-ledger";
const head = {
    generation: 1,
    groupId: "icmls_" + "a".repeat(32),
    rosterHash: "A".repeat(43),
  },
  next = {
    generation: 2,
    groupId: "icmls_" + "b".repeat(32),
    rosterHash: "B".repeat(42) + "A",
  };
const tag = "C".repeat(42) + "A",
  receipt = "00000000-0000-4000-8000-000000000001",
  other = "00000000-0000-4000-8000-000000000002",
  now = 100_000;
const marker = { ...head, archiveClosedAt: "2026-12-24T18:00:00.000Z" };
class Memory implements CutoverStore {
  rows = new Map<string, CutoverRecord>();
  failNext = false;
  async loadCutover(key: string) {
    return structuredClone(this.rows.get(key));
  }
  async saveCutover(value: CutoverRecord) {
    if (this.failNext) {
      this.failNext = false;
      throw Error("storage interrupted");
    }
    this.rows.set(value.key, structuredClone(value));
  }
}
const open = (store: Memory) =>
  CutoverLedger.open(store, "owner", "a".repeat(16), "conversation");
describe("explicit native cutover approval ledger", () => {
  it("persists only the exact receipt and actual group-state tag before dispatch, and retries must keep it", async () => {
    const store = new Memory();
    let ledger = await open(store);
    const payload = await ledger.begin(head, tag, receipt, now);
    expect(payload).toEqual({
      ...head,
      epoch: 1,
      groupStateTag: tag,
      receipt,
      expectedPlaintextWritesClosed: false,
      intent: "close-legacy-plaintext",
    });
    ledger = await open(store);
    expect(ledger.pending).toEqual(payload);
    await expect(ledger.begin(head, tag, other, now + 1)).rejects.toThrow();
    await ledger.observe(null, head, null, now + 5000);
    expect(ledger.pending).toEqual(payload);
    await ledger.observe(null, head, payload, now + 6000);
    expect(ledger.pending).toBeNull();
  });
  it("never turns an expired local click into a refreshed automatic vote", async () => {
    const store = new Memory();
    const ledger = await open(store);
    await ledger.begin(head, tag, receipt, now);
    await ledger.observe(null, head, null, now + CUTOVER_APPROVAL_MS);
    expect(ledger.pending).toBeNull();
    expect(ledger.expired).toBe(true);
    const reload = await open(store);
    expect(reload.pending).toBeNull();
    expect(reload.expired).toBe(true);
    const fresh = await reload.begin(
      head,
      tag,
      other,
      now + CUTOVER_APPROVAL_MS + 1,
    );
    expect(fresh.receipt).toBe(other);
    expect(reload.expired).toBe(false);
  });
  it("persists only an explicitly longer signed asynchronous closure vote", async () => {
    const store = new Memory();
    let ledger = await open(store);
    const vote = await ledger.begin(head, tag, receipt, now, "24h");
    ledger = await open(store);
    await ledger.observe(null, head, null, now + CUTOVER_APPROVAL_MS + 1);
    expect(ledger.pending).toEqual(vote);
    await ledger.observe(null, head, null, now + ASYNC_CUTOVER_APPROVAL_MS);
    expect(ledger.pending).toBeNull();
    expect(ledger.expired).toBe(true);
    const fresh = await open(new Memory());
    await fresh.begin(head, tag, receipt, now, "24h");
    await expect(fresh.observe(null, head, {...vote, approvalWindow:undefined}, now+1)).rejects.toThrow();
  });
  it("retires an old intent when the exact MLS generation changes", async () => {
    const ledger = await open(new Memory());
    await ledger.begin(head, tag, receipt, now);
    await ledger.observe(null, next, null, now + 1);
    expect(ledger.pending).toBeNull();
    expect(ledger.expired).toBe(true);
  });
  it("refuses an acknowledgment with swapped receipt or actual group-state tag", async () => {
    for (const forged of [
      { receipt: other },
      { groupStateTag: "D".repeat(42) + "A" },
    ]) {
      const store = new Memory();
      const ledger = await open(store);
      const payload = await ledger.begin(head, tag, receipt, now);
      await expect(
        ledger.observe(null, head, { ...payload, ...forged }, now + 1),
      ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
      await expect(open(store)).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    }
  });
  it("reconciles an exact finalized response and never reopens ordinary sending", async () => {
    const store = new Memory();
    let ledger = await open(store);
    const payload = await ledger.begin(head, tag, receipt, now);
    await ledger.observe(marker, head, payload, now + 1);
    expect(ledger.pending).toBeNull();
    expect(ledger.marker).toEqual(marker);
    ledger = await open(store);
    await ledger.observe(marker, next, null, now + 2);
    expect(ledger.marker).toEqual(marker);
    await expect(ledger.begin(next, tag, other, now + 3)).rejects.toThrow();
    await expect(ledger.observe(null, next, null, now + 4)).rejects.toThrow(
      "NATIVE_CUTOVER_QUARANTINED",
    );
    await expect(open(store)).rejects.toThrow();
  });
  it("requires exact own proof when an observed current finalized roster should expose it", async () => {
    const ledger = await open(new Memory());
    await ledger.begin(head, tag, receipt, now);
    await expect(
      ledger.observe(marker, head, null, now + 1, true),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
  });
  it("honors a genuine immutable closed marker while the old roster is no longer visible", async () => {
    const ledger = await open(new Memory());
    await ledger.begin(head, tag, receipt, now);
    await ledger.observe(marker, next, null, now + 1, false);
    expect(ledger.marker).toEqual(marker);
    expect(ledger.pending).toBeNull();
    await expect(ledger.begin(next, tag, other, now + 2)).rejects.toThrow();
  });
  it("blocks marker equivocation, impossible future closure, and durable storage failures", async () => {
    const store = new Memory();
    const ledger = await open(store);
    await ledger.observe(marker, head, null, now);
    await expect(
      ledger.observe(
        { ...marker, archiveClosedAt: "2026-12-24T18:00:01.000Z" },
        head,
        null,
        now + 1,
      ),
    ).rejects.toThrow();
    const fresh = await open(new Memory());
    await expect(
      fresh.observe(
        { ...next, archiveClosedAt: marker.archiveClosedAt },
        head,
        null,
        now,
      ),
    ).rejects.toThrow();
    const third = new Memory();
    const failed = await open(third);
    third.failNext = true;
    await expect(failed.begin(head, tag, receipt, now)).rejects.toThrow(
      "storage interrupted",
    );
    await expect(open(third)).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
  });
  it("allows explicit stale receipt retirement only for the current pending intent", async () => {
    const ledger = await open(new Memory());
    await ledger.begin(head, tag, receipt, now);
    await expect(ledger.expire(other)).rejects.toThrow();
    await ledger.expire(receipt);
    expect(ledger.pending).toBeNull();
    expect(ledger.expired).toBe(true);
  });
});

describe("native-required transport is immutable and is not a historical cutover", () => {
  it("persists closure from birth without a generation, creates no approval, and survives reload", async () => {
    const store = new Memory();
    let ledger = await open(store);
    await ledger.observe(null, null, null, now, false, true);
    expect(ledger.marker).toBeNull();
    expect(ledger.pending).toBeNull();
    expect(ledger.expired).toBe(false);
    await expect(ledger.begin(head, tag, receipt, now + 1)).rejects.toThrow();
    ledger = await open(store);
    await ledger.observe(null, head, null, now + 2, true, true);
    await ledger.observe(null, next, null, now + 3, true, true);
    expect(ledger.marker).toBeNull();
    await expect(
      ledger.observe(null, next, null, now + 4, true, false),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    await expect(open(store)).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
  });
  it("rejects changing an observed open or historic-cutover transport into required", async () => {
    for (const prior of [null, marker]) {
      const ledger = await open(new Memory());
      await ledger.observe(prior, head, null, now);
      await expect(
        ledger.observe(null, head, null, now + 1, true, true),
      ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    }
  });
  it("rejects fabricated historical closure proof and pre-existing pending approval", async () => {
    const ledger = await open(new Memory());
    await expect(
      ledger.observe(marker, head, null, now, true, true),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    const pending = await open(new Memory());
    const payload = await pending.begin(head, tag, receipt, now);
    await expect(
      pending.observe(null, head, payload, now + 1, true, true),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
  });
});

describe("mandatory existing-chat policy versus historic signed closure", () => {
  const policy = {
    policyId: "private-human-v1" as const,
    archiveClosedAt: "2026-12-24T18:00:00.000Z",
    requiredAt: "2026-12-24T18:02:00.000Z",
    legacyUploadDrainUntil: "2026-12-24T18:03:00.000Z",
    predecessor: head,
  };
  it("allows an open thread to become policy-required and retires the old activation intent", async () => {
    const store = new Memory();
    let ledger = await open(store);
    await ledger.observe(null, head, null, now);
    await ledger.begin(head, tag, receipt, now + 1);
    await ledger.observe(null, head, null, now + 2, false, false, policy, head);
    expect(ledger.pending).toBeNull();
    expect(ledger.marker).toBeNull();
    expect(ledger.legacyMarker).toEqual(policy);
    expect(ledger.expired).toBe(false);
    ledger = await open(store);
    await ledger.observe(null, next, null, now + 3, true, false, policy, next);
    expect(ledger.legacyMarker).toEqual(policy);
    await expect(ledger.begin(next, tag, other, now + 4)).rejects.toThrow();
    await expect(ledger.observe(null, next, null, now + 5)).rejects.toThrow(
      "NATIVE_CUTOVER_QUARANTINED",
    );
    await expect(open(store)).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
  });
  it("blocks any marker equivocation, premature materialization or invented predecessor", async () => {
    for (const altered of [
      { ...policy, archiveClosedAt: "2026-12-24T18:00:01.000Z" },
      { ...policy, requiredAt: "2026-12-24T18:02:01.000Z" },
      { ...policy, legacyUploadDrainUntil: null },
      { ...policy, predecessor: null },
      { ...policy, predecessor: next },
      { ...policy, policyId: "other" } as unknown as typeof policy,
    ]) {
      const ledger = await open(new Memory());
      await ledger.observe(null, head, null, now, false, false, policy, head);
      await expect(
        ledger.observe(null, next, null, now + 1, true, false, altered, next),
      ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    }
    const missing = await open(new Memory());
    await expect(
      missing.observe(
        null,
        head,
        null,
        now,
        false,
        false,
        { ...policy, predecessor: null },
        head,
      ),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    const impossible = await open(new Memory());
    await expect(
      impossible.observe(
        null,
        head,
        null,
        now,
        false,
        false,
        { ...policy, requiredAt: "2026-12-24T17:59:59.000Z" },
        head,
      ),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
  });
  it("never relabels birth/historical markers or accepts historical approval in policy mode", async () => {
    const birth = await open(new Memory());
    await birth.observe(null, null, null, now, false, true);
    await expect(
      birth.observe(null, head, null, now + 1, false, false, policy),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    const historic = await open(new Memory());
    await historic.observe(marker, head, null, now);
    await expect(
      historic.observe(null, head, null, now + 1, false, false, policy),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
    const own = await open(new Memory());
    const payload = await own.begin(head, tag, receipt, now);
    await expect(
      own.observe(null, head, payload, now + 1, true, false, policy),
    ).rejects.toThrow("NATIVE_CUTOVER_QUARANTINED");
  });
});
