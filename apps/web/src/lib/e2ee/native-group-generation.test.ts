import { describe, expect, it } from "vitest";
import {
  GroupGenerationLedger,
  groupGenerationLedgerKey,
  type GroupGenerationObservation,
  type GroupGenerationState,
  type GroupGenerationStore,
} from "./native-group-generation";
import type { GenerationHead } from "./native-dm-generation";
const owner = "owner-test",
  conversation = "group-test",
  self = "a".repeat(16),
  bob = "b".repeat(16),
  carol = "c".repeat(16),
  replacement = "d".repeat(16);
const selected = [self, bob, carol];
const receipts = [
  "00000000-0000-4000-8000-000000000001",
  "00000000-0000-4000-8000-000000000002",
  "00000000-0000-4000-8000-000000000003",
];
const head = (n: number): GenerationHead => ({
  generation: n,
  groupId: `icmls_${n.toString(16).repeat(32)}`,
  rosterHash: n.toString(16).repeat(42) + "A",
});
const first = head(1),
  second = head(2),
  third = head(3);
function observed(
  restartFrom: GenerationHead | null,
  previous: GenerationHead | null,
  state: GroupGenerationObservation["state"] = "pending",
  receipt = receipts[0]!,
  coordinator = self,
  roster = selected,
): GroupGenerationObservation {
  const visible = ["pending", "quarantined", "active"].includes(state);
  return {
    restartFrom,
    previous,
    state,
    transitionReceipt: visible ? receipt : null,
    coordinatorDeviceId: visible ? coordinator : null,
    roster: visible ? roster.map((deviceId) => ({ deviceId })) : [],
  };
}
class Memory implements GroupGenerationStore {
  rows = new Map<string, GroupGenerationState>();
  failNext = false;
  async loadGroupGeneration(key: string) {
    return structuredClone(this.rows.get(key));
  }
  async saveGroupGeneration(state: GroupGenerationState) {
    if (this.failNext) {
      this.failNext = false;
      throw Error("interrupted write");
    }
    this.rows.set(state.key, structuredClone(state));
  }
}
const open = (
  store: Memory,
  predecessor: GenerationHead | null = null,
  previous: GenerationHead | null = null,
  hasJournal = false,
) =>
  GroupGenerationLedger.open(
    store,
    owner,
    self,
    conversation,
    predecessor,
    previous,
    hasJournal,
  );
async function active(store: Memory) {
  const ledger = await open(store);
  for (const phase of ["pending", "quarantined", "active"] as const)
    await ledger.observe(observed(first, null, phase));
  return ledger;
}

describe("native MLS full roster successor ledger", () => {
  it("persists only an exact explicit all-device request across reload", async () => {
    const store = new Memory();
    let ledger = await open(store);
    const intent = await ledger.begin(selected, null, receipts[0]);
    expect(intent).toEqual({
      selectedDeviceIds: selected,
      receipt: receipts[0],
      previous: null,
    });
    ledger = await open(store);
    expect(ledger.pending).toEqual(intent);
    await expect(
      ledger.begin([self, bob], null, receipts[1]),
    ).rejects.toThrow();
    await ledger.observe(observed(first, null));
    expect(ledger.pending).toBeNull();
    expect(ledger.head).toEqual(first);
  });
  it.each(
    [
      [self],
      [bob, carol],
      [self, self, bob],
      [self, carol, bob],
      [self, bob, "bad"],
    ].map((ids) => [ids] as const),
  )("refuses invalid selection %j before persisting", async (ids) => {
    const store = new Memory();
    const ledger = await open(store);
    await expect(ledger.begin(ids, null, receipts[0])).rejects.toThrow();
    expect(ledger.pending).toBeNull();
  });
  it.each(
    [
      [self, bob],
      [self, bob, replacement],
      [self, bob, carol, replacement],
    ].map((ids) => [ids] as const),
  )(
    "refuses same receipt ACK with a missing, substituted or extra leaf: %j",
    async (ids) => {
      const store = new Memory();
      const ledger = await open(store);
      await ledger.begin(selected, null, receipts[0]);
      await expect(
        ledger.observe(
          observed(first, null, "pending", receipts[0], self, ids),
        ),
      ).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
      await expect(open(store)).rejects.toThrow(
        "NATIVE_GENERATION_TRANSITION_QUARANTINED",
      );
    },
  );
  it("fences an old full roster before replacement or membership change", async () => {
    const store = new Memory();
    const ledger = await active(store);
    const next = [self, bob, replacement];
    await ledger.begin(next, first, receipts[1]);
    await ledger.observe(
      observed(second, first, "pending", receipts[1], self, next),
    );
    expect(ledger.pending).toBeNull();
    expect(ledger.head).toEqual(second);
    await expect(
      ledger.observe(observed(first, null, "active")),
    ).rejects.toThrow("NATIVE_GENERATION_TRANSITION_QUARANTINED");
  });
  it("imports only the exact prior V2 watermark, including its predecessor", async () => {
    const store = new Memory();
    const ledger = await open(store, second, first);
    await ledger.observe(observed(second, first, "unrequested"));
    await ledger.begin(selected, second, receipts[2]);
    await ledger.observe(observed(third, second, "pending", receipts[2]));
    expect((await open(store)).head).toEqual(third);
    expect(
      store.rows.get(groupGenerationLedgerKey(owner, self, conversation))
        ?.pending,
    ).toBeNull();
  });
  it("blocks surviving V3 journals without a matching durable high-water mark", async () => {
    const store = new Memory();
    await expect(open(store, second, first, true)).rejects.toThrow(
      "NATIVE_GENERATION_LEDGER_MISSING",
    );
    expect(store.rows.size).toBe(0);
  });
  it("does not adopt a skipped or forked successor chain", async () => {
    for (const forged of [
      observed(third, second),
      observed(second, { ...first, rosterHash: "F".repeat(42) + "A" }),
      observed(second, first, "pending", receipts[1], self, [self, bob, bob]),
    ]) {
      const store = new Memory();
      await expect((await active(store)).observe(forged)).rejects.toThrow(
        "NATIVE_GENERATION_TRANSITION_QUARANTINED",
      );
    }
  });
  it("caps generations before persisting and quarantines interrupted intent storage", async () => {
    const store = new Memory();
    const ledger = await open(store);
    await ledger.observe(observed(head(8), head(7), "unrequested"));
    await expect(
      ledger.begin(selected, head(8), receipts[0]),
    ).rejects.toThrow();
    expect(ledger.pending).toBeNull();
    const fresh = new Memory();
    const secondLedger = await open(fresh);
    fresh.failNext = true;
    await expect(
      secondLedger.begin(selected, null, receipts[1]),
    ).rejects.toThrow("interrupted write");
    await expect(open(fresh)).rejects.toThrow(
      "NATIVE_GENERATION_TRANSITION_QUARANTINED",
    );
  });
});

describe("existing mandatory policy generation request durability", () => {
  const policy = {
    policyId: "private-human-v1" as const,
    archiveClosedAt: "2026-12-24T18:00:00.000Z",
  };
  it("retires unbound stale clicks before observing the old terminal group and requires a fresh policy tuple", async () => {
    const store = new Memory();
    let ledger = await active(store);
    await ledger.begin(selected, first, receipts[1]);
    ledger = await open(store);
    await ledger.reconcileLegacyPolicy(policy);
    expect(ledger.pending).toBeNull();
    await ledger.observe(observed(first, null, "invalidated"));
    expect(ledger.head).toEqual(first);
    const intent = await ledger.begin(selected, first, receipts[2], policy);
    expect(intent).toEqual({
      selectedDeviceIds: selected,
      receipt: receipts[2],
      previous: first,
      nativeRequiredLegacyPolicy: policy,
    });
    ledger = await open(store);
    await ledger.reconcileLegacyPolicy(policy);
    expect(ledger.pending).toEqual(intent);
    await ledger.observe(observed(second, first, "pending", receipts[2]));
    expect(ledger.head).toEqual(second);
    expect(ledger.pending).toBeNull();
  });
  it("quarantines a different policy tuple on reload instead of generating another receipt", async () => {
    for (const changed of [
      null,
      { ...policy, archiveClosedAt: "2026-12-24T18:00:01.000Z" },
    ]) {
      const store = new Memory(),
        ledger = await open(store);
      await ledger.begin(selected, null, receipts[0], policy);
      const reload = await open(store);
      await expect(reload.reconcileLegacyPolicy(changed)).rejects.toThrow(
        "NATIVE_GENERATION_TRANSITION_QUARANTINED",
      );
      await expect(open(store)).rejects.toThrow(
        "NATIVE_GENERATION_TRANSITION_QUARANTINED",
      );
    }
  });
  it("is crash-idempotent when old pending request reconciliation precedes head observation", async () => {
    const store = new Memory(),
      ledger = await active(store);
    await ledger.begin(selected, first, receipts[1]);
    await ledger.reconcileLegacyPolicy(policy);
    const reload = await open(store);
    await reload.reconcileLegacyPolicy(policy);
    expect(reload.pending).toBeNull();
    await reload.observe(observed(second, first, "pending", receipts[2], bob));
    expect(reload.head).toEqual(second);
  });
});
