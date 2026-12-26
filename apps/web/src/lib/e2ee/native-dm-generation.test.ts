import { describe, expect, it } from "vitest";
import {
  GenerationLedger,
  generationLedgerKey,
  type GenerationHead,
  type GenerationObservation,
  type GenerationState,
  type GenerationStore,
} from "./native-dm-generation";

const owner = "owner-test";
const thread = "thread-test";
const self = "a".repeat(16);
const peer = "b".repeat(16);
const rival = "c".repeat(16);
const receipts = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
  "00000000-0000-4000-8000-000000000003",
];
const head = (generation: number, tag = generation.toString(16)): GenerationHead => ({
  generation,
  groupId: `icmls_${tag.repeat(32)}`,
  rosterHash: tag.repeat(42) + "A",
});
const first = head(1);
const second = head(2);
const third = head(3);

function observed(
  restartFrom: GenerationHead | null,
  previous: GenerationHead | null,
  state: GenerationObservation["state"] = "pending",
  transitionReceipt = receipts[0]!,
  coordinatorDeviceId = self,
): GenerationObservation {
  const selected = ["pending", "quarantined", "active"].includes(state);
  return {
    restartFrom,
    previous,
    state,
    transitionReceipt: selected ? transitionReceipt : null,
    coordinatorDeviceId: selected ? coordinatorDeviceId : null,
    roster: selected
      ? [{ deviceId: self }, { deviceId: peer }]
      : [],
  };
}

class MemoryStore implements GenerationStore {
  readonly records = new Map<string, GenerationState>();
  failNextSave = false;
  async loadGeneration(key: string) {
    const value = this.records.get(key);
    return value ? structuredClone(value) : undefined;
  }
  async saveGeneration(state: GenerationState) {
    if (this.failNextSave) {
      this.failNextSave = false;
      throw Error("Synthetic interrupted durable write");
    }
    this.records.set(state.key, structuredClone(state));
  }
}
const open = (store: GenerationStore, legacy: GenerationHead | null = null) =>
  GenerationLedger.open(store, owner, self, thread, legacy);
const reopenBlocked = (store: GenerationStore) =>
  expect(open(store)).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");

async function activeHead(store: GenerationStore) {
  const ledger = await open(store);
  await ledger.observe(observed(first, null, "pending"));
  await ledger.observe(observed(first, null, "quarantined"));
  await ledger.observe(observed(first, null, "active"));
  return ledger;
}

describe("native MLS durable fresh-generation high-water mark", () => {
  it("persists a stable exact request before dispatch and acknowledges only its successor after reload", async () => {
    const store = new MemoryStore();
    let ledger = await open(store);
    await ledger.observe(observed(null, null, "unrequested"));
    const intent = await ledger.begin(peer, null, receipts[0]);
    expect(intent).toEqual({ peerDeviceId: peer, receipt: receipts[0], previous: null });
    ledger = await open(store);
    expect(ledger.pending).toEqual(intent);
    await expect(ledger.begin(peer, null, receipts[1])).rejects.toThrow("NATIVE_GENERATION_REQUEST_NOT_CURRENT");
    await ledger.observe(observed(null, null, "unrequested"));
    expect(ledger.pending).toEqual(intent);
    await ledger.observe(observed(first, null, "pending", receipts[0]));
    expect(ledger.head).toEqual(first);
    expect(ledger.pending).toBeNull();
    expect((await open(store)).head).toEqual(first);
  });

  it("blocks same-generation state rollback after invalidation, including after reload", async () => {
    const store = new MemoryStore();
    const ledger = await activeHead(store);
    await ledger.observe(observed(first, null, "invalidated"));
    await expect(ledger.observe(observed(first, null, "active"))).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
    await reopenBlocked(store);
  });

  it("accepts only an exact direct successor and refuses old scopes after its receipt", async () => {
    const store = new MemoryStore();
    let ledger = await activeHead(store);
    const intent = await ledger.begin(peer, first, receipts[1]);
    ledger = await open(store);
    expect(ledger.pending).toEqual(intent);
    await ledger.observe(observed(first, null, "active"));
    expect(ledger.pending).toEqual(intent);
    await ledger.observe(observed(second, first, "pending", receipts[1]));
    expect(ledger.head).toEqual(second);
    expect(ledger.pending).toBeNull();
    await expect(ledger.begin(peer, first, receipts[2])).rejects.toThrow("NATIVE_GENERATION_REQUEST_NOT_CURRENT");
    await expect(ledger.observe(observed(first, null, "active"))).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
    await reopenBlocked(store);
  });

  it.each([
    ["another group at the same generation", observed(head(1, "f"), null)],
    ["a changed roster at the same generation", observed({ ...first, rosterHash: "F".repeat(42) + "A" }, null)],
    ["a successor with a substituted predecessor", observed(second, head(1, "f"))],
    ["a skipped successor chain", observed(third, second)],
    ["reused group identity", observed({ ...second, groupId: first.groupId }, first)],
    ["reused roster digest", observed({ ...second, rosterHash: first.rosterHash }, first)],
    ["same-generation receipt equivocation", observed(first, null, "active", receipts[1])],
    ["same-generation coordinator equivocation", observed(first, null, "active", receipts[0], peer)],
    ["pending state rollback", observed(first, null, "pending")],
  ] as const)("quarantines %s", async (_name, forged) => {
    const store = new MemoryStore();
    const ledger = await activeHead(store);
    await expect(ledger.observe(forged)).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
    await reopenBlocked(store);
  });

  it("does not assign a rival receipt to this device's own pending explicit request", async () => {
    const store = new MemoryStore();
    const ledger = await activeHead(store);
    await ledger.begin(peer, first, receipts[1]);
    await expect(ledger.observe(observed(second, first, "pending", receipts[2], self))).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
    await reopenBlocked(store);
  });

  it("does not accept an exact receipt ack with the wrong initiator or selected peer", async () => {
    const variants = [
      observed(second, first, "pending", receipts[1], peer),
      { ...observed(second, first, "pending", receipts[1]), roster: [{ deviceId: self }, { deviceId: rival }] },
    ];
    for (const forged of variants) {
      const store = new MemoryStore();
      const ledger = await activeHead(store);
      await ledger.begin(peer, first, receipts[1]);
      await expect(ledger.observe(forged)).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
      await reopenBlocked(store);
    }
  });

  it("retires an old intent if the peer's distinct explicit request won the server CAS", async () => {
    const store = new MemoryStore();
    const ledger = await activeHead(store);
    await ledger.begin(peer, first, receipts[1]);
    await ledger.observe(observed(second, first, "pending", receipts[2], peer));
    expect(ledger.head).toEqual(second);
    expect(ledger.pending).toBeNull();
    await expect(ledger.begin(peer, first, receipts[1])).rejects.toThrow("NATIVE_GENERATION_REQUEST_NOT_CURRENT");
  });

  it("seeds only v1 group metadata and refuses missing, changed, or nonconsecutive predecessors", async () => {
    const variants = [
      observed(null, null, "unrequested"),
      observed(head(1, "f"), null, "unrequested"),
      observed(second, head(1, "f")),
      observed(third, second),
    ];
    for (const forged of variants) {
      const store = new MemoryStore();
      const ledger = await open(store, first);
      expect(ledger.head).toEqual(first);
      await expect(ledger.observe(forged)).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
      await reopenBlocked(store);
    }
    const store = new MemoryStore();
    const ledger = await open(store, first);
    await ledger.observe(observed(first, null, "unrequested"));
    await ledger.observe(observed(second, first, "pending", receipts[1], peer));
    expect((await open(store, first)).head).toEqual(second);
    expect(ledger.pending).toBeNull();
  });

  it("allows an unobserved device to see metadata but does not invent any local consent or content", async () => {
    const store = new MemoryStore();
    const ledger = await open(store);
    await ledger.observe(observed(third, second, "unrequested"));
    expect(ledger.head).toEqual(third);
    expect(ledger.pending).toBeNull();
    expect(store.records.get(generationLedgerKey(owner, self, thread))).toMatchObject({ rank: 0, receipt: null, coordinator: null });
  });

  it("refuses partial local storage loss rather than re-seeding a missing ledger over a v2 journal", async () => {
    const store = new MemoryStore();
    await expect(GenerationLedger.open(store, owner, self, thread, first, true)).rejects.toThrow("NATIVE_GENERATION_LEDGER_MISSING");
    expect(store.records.size).toBe(0);
    await activeHead(store);
    expect((await GenerationLedger.open(store, owner, self, thread, null, true)).head).toEqual(first);
  });

  it("blocks a fabricated initial request successor with skipped history", async () => {
    const store = new MemoryStore();
    const ledger = await open(store);
    await ledger.begin(peer, null, receipts[0]);
    await expect(ledger.observe(observed(second, first, "pending", receipts[2], peer))).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
    await reopenBlocked(store);
  });

  it("rejects selected groups with no local device, duplicated participants, or extra participants", async () => {
    const variants = [
      { ...observed(first, null, "pending", receipts[0], peer), roster: [{ deviceId: peer }, { deviceId: rival }] },
      { ...observed(first, null), roster: [{ deviceId: self }, { deviceId: self }] },
      { ...observed(first, null), roster: [{ deviceId: self }, { deviceId: peer }, { deviceId: rival }] },
    ];
    for (const forged of variants) {
      const store = new MemoryStore();
      await expect((await open(store)).observe(forged)).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
      await reopenBlocked(store);
    }
  });

  it("enforces the bounded eight-generation pilot limit before persisting an impossible restart", async () => {
    const store = new MemoryStore();
    const ledger = await open(store);
    const eight = head(8);
    await ledger.observe(observed(eight, head(7), "unrequested"));
    await expect(ledger.begin(peer, eight, receipts[0])).rejects.toThrow("NATIVE_GENERATION_REQUEST_NOT_CURRENT");
    expect(ledger.pending).toBeNull();
    await expect(ledger.observe(observed(head(9), eight, "pending"))).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
    await reopenBlocked(store);
  });

  it("stops a failed durable mutation and persists the quarantine instead of dispatching a request", async () => {
    const store = new MemoryStore();
    const ledger = await activeHead(store);
    store.failNextSave = true;
    await expect(ledger.begin(peer, first, receipts[1])).rejects.toThrow("Synthetic interrupted durable write");
    expect(ledger.pending).toBeNull();
    await reopenBlocked(store);
  });

  it("binds persisted state to the exact account, device and ordinary thread", async () => {
    const store = new MemoryStore();
    await activeHead(store);
    for (const [o, d, c] of [["another-owner", self, thread], [owner, rival, thread], [owner, self, "another-thread"]] as const) {
      expect((await GenerationLedger.open(store, o, d, c)).head).toBeNull();
    }
    expect((await open(store)).head).toEqual(first);
  });
});
