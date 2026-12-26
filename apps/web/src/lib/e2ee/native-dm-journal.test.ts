import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DurableDmJournal,
  journalScope,
  type Cached,
  type JournalState,
  type JournalStore,
  type Scope,
  type Sent,
} from "./native-dm-journal";

beforeEach(async () => {
  const key = await webcrypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("CryptoKey", Object.getPrototypeOf(key).constructor);
});
afterEach(() => vi.unstubAllGlobals());

const scope: Scope = {
  ownerId: "alice",
  deviceId: "0123456789abcdef",
  conversationId: "conversation-alpha",
  generation: 1,
  groupId: "group-alpha",
  rosterHash: "roster-alpha",
};

class MemoryStore implements JournalStore {
  readonly rows = new Map<string, JournalState>();
  blockNext?: Promise<void>;
  failNext = false;
  async load(key: string) {
    const row = this.rows.get(key);
    return row && structuredClone(row);
  }
  async save(state: JournalState) {
    const gate = this.blockNext;
    this.blockNext = undefined;
    if (gate) await gate;
    if (this.failNext) {
      this.failNext = false;
      throw new Error("storage unavailable");
    }
    this.rows.set(state.scope, structuredClone(state));
  }
}

async function prepareSend(
  journal: DurableDmJournal,
  message = "local plaintext canary",
) {
  const receipt = await journal.begin("send");
  const cached = await journal.protect(message, receipt, scope.deviceId);
  const bytes = "Y2lwaGVydGV4dA";
  const payload = JSON.stringify({
    generation: scope.generation,
    receipt,
    bytes,
  });
  await journal.ready("send", payload, receipt, cached);
  const event: Sent = {
    seq: 1,
    receipt,
    bytes,
    deviceId: scope.deviceId,
    kind: "application",
  };
  return { receipt, bytes, payload, event };
}

describe("native DM durable journal security invariants", () => {
  it("quarantines an interrupted prepared Wire mutation on reopen and never creates missing state implicitly", async () => {
    const store = new MemoryStore();
    await expect(DurableDmJournal.open(store, scope, false)).rejects.toThrow();
    const journal = await DurableDmJournal.open(store, scope, true);
    expect((await store.load(journalScope(scope)))?.cacheKey.extractable).toBe(
      false,
    );
    await journal.begin("send");
    expect((await store.load(journalScope(scope)))?.phase).toBe("preparing");
    const reopened = await DurableDmJournal.open(store, scope, false);
    expect(reopened.phase).toBe("quarantine");
    expect((await store.load(journalScope(scope)))?.phase).toBe("quarantine");
    await expect(reopened.begin("send")).rejects.toThrow();
    await expect(reopened.messages()).rejects.toThrow();
    await expect(
      DurableDmJournal.open(store, { ...scope, ownerId: "bob" }, false),
    ).rejects.toThrow();
    await expect(
      DurableDmJournal.open(store, { ...scope, generation: 2 }, false),
    ).rejects.toThrow();
  });

  it("persists one exact ciphertext receipt and allows retry, but rejects an altered acknowledgement", async () => {
    const store = new MemoryStore(),
      journal = await DurableDmJournal.open(store, scope, true);
    const { receipt, bytes, payload, event } = await prepareSend(journal);
    expect(JSON.stringify(await store.load(journalScope(scope)))).not.toContain(
      "local plaintext canary",
    );
    const reopened = await DurableDmJournal.open(store, scope, false);
    expect(reopened.pendingOutbox).toMatchObject({
      action: "send",
      receipt,
      payload,
    });
    await expect(reopened.begin("send")).rejects.toThrow();
    for (const forged of [
      { ...event, receipt: "different-receipt" },
      { ...event, seq: 2 },
      { ...event, deviceId: "ffffffffffffffff" },
      { ...event, bytes: "Zm9yZ2Vk" },
      { ...event, kind: "commit" as const },
    ]) {
      await expect(reopened.acknowledge(1, forged)).rejects.toThrow();
      expect(reopened.phase).toBe("outbox");
      expect(reopened.pendingOutbox?.payload).toBe(payload);
    }
    await reopened.acknowledge(1, event);
    expect(reopened.phase).toBe("idle");
    expect(reopened.pendingOutbox).toBeUndefined();
    await expect(
      reopened.advanceOwn({ ...event, bytes: "Zm9yZ2Vk" }),
    ).rejects.toThrow();
    expect(reopened.cursor).toBe(0);
    await reopened.advanceOwn({ ...event, bytes });
    expect(reopened.cursor).toBe(1);
    expect(await reopened.messages()).toEqual([
      { seq: 1, deviceId: scope.deviceId, text: "local plaintext canary" },
    ]);
  });

  it("admits only one concurrent begin even inside an existing device lock", async () => {
    const store = new MemoryStore(),
      journal = await DurableDmJournal.open(store, scope, true);
    let release!: () => void;
    store.blockNext = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = journal.begin("send", "first-receipt-0001");
    const second = journal.begin("send", "second-receipt-002");
    // Install both rejection handlers before releasing the storage transaction.
    const all = Promise.allSettled([first, second]);
    release();
    const results = await all;
    expect(results.map((x) => x.status)).toEqual(["fulfilled", "rejected"]);
    expect((await store.load(journalScope(scope)))?.intent).toEqual({
      kind: "send",
      receipt: "first-receipt-0001",
    });
  });

  it("rejects mismatched cached receipt/device and enforces contiguous inbound delivery", async () => {
    const store = new MemoryStore(),
      journal = await DurableDmJournal.open(store, scope, true);
    const receipt = await journal.begin("send");
    const cached = await journal.protect("private", receipt, scope.deviceId);
    const payload = JSON.stringify({
      generation: 1,
      receipt,
      bytes: "Y2lwaGVydGV4dA",
    });
    for (const wrong of [
      { ...cached, receipt: "other-receipt-0000" },
      { ...cached, deviceId: "ffffffffffffffff" },
    ] satisfies Cached[]) {
      await expect(
        journal.ready("send", payload, receipt, wrong),
      ).rejects.toThrow();
      expect(journal.phase).toBe("preparing");
    }
    // A separate fresh generation fixture verifies inbound commit.
    const otherScope = { ...scope, generation: 2 };
    const receiver = await DurableDmJournal.open(store, otherScope, true);
    const inboundReceipt = await receiver.begin("receive");
    const inbound = await receiver.protect(
      "authenticated peer message",
      inboundReceipt,
      "ffffffffffffffff",
    );
    await expect(
      receiver.received(2, inboundReceipt, inbound),
    ).rejects.toThrow();
    await expect(
      receiver.received(1, inboundReceipt, {
        ...inbound,
        receipt: "forged-receipt-0000",
      }),
    ).rejects.toThrow();
    expect(receiver.cursor).toBe(0);
    await receiver.received(1, inboundReceipt, inbound);
    expect(receiver.cursor).toBe(1);
    expect(await receiver.messages()).toEqual([
      {
        seq: 1,
        deviceId: "ffffffffffffffff",
        text: "authenticated peer message",
      },
    ]);
  });

  it("rejects extra cleartext, duplicate JSON names and noncanonical bytes in both fresh and resumed outboxes", async () => {
    const store = new MemoryStore(),
      journal = await DurableDmJournal.open(store, scope, true);
    const receipt = await journal.begin("send");
    const payload = JSON.stringify({ generation: 1, receipt, bytes: "YQ" });
    for (const bad of [
      JSON.stringify({
        generation: 1,
        receipt,
        bytes: "YQ",
        text: "plaintext-canary",
      }),
      `{"generation":1,"receipt":"${receipt}","bytes":"plaintext-canary","bytes":"YQ"}`,
      JSON.stringify({ generation: 1, receipt, bytes: "YR" }), // nonzero base64 padding bits
      JSON.stringify({ generation: 1, receipt, bytes: "YQ==" }),
      JSON.stringify({ generation: 2, receipt, bytes: "YQ" }),
    ]) {
      await expect(journal.ready("send", bad, receipt)).rejects.toThrow();
      expect(journal.phase).toBe("preparing");
    }
    expect(JSON.stringify(await store.load(journalScope(scope)))).not.toContain(
      "plaintext-canary",
    );
    await journal.ready("send", payload, receipt);
    const persisted = (await store.load(journalScope(scope)))!;
    persisted.outbox!.payload = JSON.stringify({
      generation: 1,
      receipt,
      bytes: "YQ",
      text: "plaintext-canary",
    });
    await store.save(persisted);
    const reopened = await DurableDmJournal.open(store, scope, false);
    expect(reopened.phase).toBe("quarantine");
    expect(reopened.pendingOutbox).toBeUndefined();
    expect(JSON.stringify(await store.load(journalScope(scope)))).not.toContain(
      "plaintext-canary",
    );
  });

  it("validates the distinct package and initial commit envelopes and does not invent an application acknowledgement", async () => {
    const store = new MemoryStore(),
      journal = await DurableDmJournal.open(store, scope, true);
    const packageReceipt = await journal.begin("publishPackage");
    const signature = Buffer.alloc(64, 42).toString("base64url");
    await expect(
      journal.ready(
        "publishPackage",
        JSON.stringify({
          generation: 1,
          bytes: "YQ",
          signature,
          receipt: packageReceipt,
        }),
        packageReceipt,
      ),
    ).rejects.toThrow();
    await expect(
      journal.ready(
        "publishPackage",
        JSON.stringify({ generation: 1, bytes: "YQ", signature: "YQ" }),
        packageReceipt,
      ),
    ).rejects.toThrow();
    await journal.ready(
      "publishPackage",
      JSON.stringify({ generation: 1, bytes: "YQ", signature }),
      packageReceipt,
    );
    await expect(journal.acknowledge(1)).rejects.toThrow();
    await journal.acknowledge();
    expect(journal.cursor).toBe(0);
    const receipt = await journal.begin("commit");
    await expect(
      journal.ready(
        "commit",
        JSON.stringify({ generation: 1, receipt, bytes: "YQ" }),
        receipt,
      ),
    ).rejects.toThrow();
    await journal.ready(
      "commit",
      JSON.stringify({ generation: 1, receipt, bytes: "YQ", welcome: "Yg" }),
      receipt,
    );
    const event: Sent = {
      seq: 1,
      receipt,
      deviceId: scope.deviceId,
      kind: "commit",
      bytes: "YQ",
    };
    await expect(
      journal.acknowledge(2, { ...event, seq: 2 }),
    ).rejects.toThrow();
    await journal.acknowledge(1, event);
    await journal.advanceOwn(event);
    expect(journal.cursor).toBe(1);
    expect(await journal.messages()).toEqual([]);
  });

  it("fails closed when durable storage fails after an operation is prepared", async () => {
    const store = new MemoryStore(),
      journal = await DurableDmJournal.open(store, scope, true);
    const receipt = await journal.begin("commit");
    store.failNext = true;
    await expect(
      journal.ready(
        "commit",
        JSON.stringify({ generation: 1, receipt, bytes: "YQ", welcome: "Yg" }),
        receipt,
      ),
    ).rejects.toThrow();
    expect(journal.phase).toBe("quarantine");
    const reopened = await DurableDmJournal.open(store, scope, false);
    expect(reopened.phase).toBe("quarantine");
    await expect(reopened.messages()).rejects.toThrow();
  });
});

describe("native DM successor journal isolation", () => {
  const first: Scope = {
    ...scope,
    protocol: 2,
    groupId: "icmls_" + "1".repeat(32),
    rosterHash: "A".repeat(43),
  };
  const next: Scope = {
    ...first,
    generation: 2,
    groupId: "icmls_" + "2".repeat(32),
    rosterHash: "B".repeat(42) + "A",
  };
  it("never reuses a predecessor outbox, cursor, journal key or local cache", async () => {
    const store = new MemoryStore();
    const old = await DurableDmJournal.open(store, first, true);
    const receipt = await old.begin("send");
    const cached = await old.protect(
      "old generation secret",
      receipt,
      scope.deviceId,
    );
    const payload = JSON.stringify({
      generation: first.generation,
      groupId: first.groupId,
      rosterHash: first.rosterHash,
      receipt,
      bytes: "Y2lwaGVydGV4dA",
    });
    await old.ready("send", payload, receipt, cached);
    const successor = await DurableDmJournal.open(store, next, true);
    expect(journalScope(next)).not.toBe(journalScope(first));
    expect(journalScope(first)).not.toBe(
      journalScope({ ...first, protocol: undefined }),
    );
    expect(successor.pendingOutbox).toBeUndefined();
    expect(successor.cursor).toBe(0);
    expect(await successor.messages()).toEqual([]);
    expect((await store.load(journalScope(first)))?.outbox?.payload).toBe(
      payload,
    );
    expect((await store.load(journalScope(first)))?.cacheKey).not.toBe(
      (await store.load(journalScope(next)))?.cacheKey,
    );
  });
  it("rejects an old-generation, wrong-group, or wrong-roster envelope before it enters the new outbox", async () => {
    const store = new MemoryStore();
    const journal = await DurableDmJournal.open(store, next, true);
    const receipt = await journal.begin("send");
    const current = {
      generation: next.generation,
      groupId: next.groupId,
      rosterHash: next.rosterHash,
      receipt,
      bytes: "Y2lwaGVydGV4dA",
    };
    for (const stale of [
      { generation: first.generation },
      { groupId: first.groupId },
      { rosterHash: first.rosterHash },
    ]) {
      await expect(
        journal.ready(
          "send",
          JSON.stringify({ ...current, ...stale }),
          receipt,
        ),
      ).rejects.toThrow();
      expect(journal.pendingOutbox).toBeUndefined();
    }
    await expect(
      journal.ready(
        "send",
        JSON.stringify({
          generation: next.generation,
          receipt,
          bytes: current.bytes,
        }),
        receipt,
      ),
    ).rejects.toThrow();
    await journal.ready("send", JSON.stringify(current), receipt);
    expect(journal.pendingOutbox?.payload).toBe(JSON.stringify(current));
  });
});

describe("v2 native attachment journal boundary",()=>{
  const v2:Scope={...scope,protocol:2,generation:2};
  const attachmentId=Buffer.alloc(32,9).toString("base64url"),otherId=Buffer.alloc(32,10).toString("base64url");
  it("binds the opaque reference to encrypted local cache, exact persisted send and own event receipt",async()=>{
    const store=new MemoryStore(),journal=await DurableDmJournal.open(store,v2,true);
    const receipt=await journal.begin("send"),descriptor="local descriptor private key and name";
    const cached=await journal.protect(descriptor,receipt,v2.deviceId,attachmentId);
    const payload={generation:v2.generation,groupId:v2.groupId,rosterHash:v2.rosterHash,receipt,bytes:"YQ",attachmentIds:[attachmentId]};
    await expect(journal.ready("send",JSON.stringify({...payload,attachmentIds:[otherId]}),receipt,cached)).rejects.toThrow();
    await expect(journal.ready("send",JSON.stringify({...payload,attachmentIds:[attachmentId,otherId]}),receipt,cached)).rejects.toThrow();
    await journal.ready("send",JSON.stringify(payload),receipt,cached);
    expect(JSON.stringify(await store.load(journalScope(v2)))).not.toContain(descriptor);
    const reopened=await DurableDmJournal.open(store,v2,false);
    const event:Sent={seq:1,deviceId:v2.deviceId,receipt,bytes:payload.bytes,kind:"application",attachmentIds:[attachmentId]};
    await expect(reopened.acknowledge(1,{...event,attachmentIds:[otherId]})).rejects.toThrow();
    await reopened.acknowledge(1,event);
    await expect(reopened.advanceOwn({...event,attachmentIds:[otherId]})).rejects.toThrow();
    await reopened.advanceOwn(event);
    expect(await reopened.messages()).toEqual([]); // Legacy text view never emits a descriptor.
    expect(await reopened.messageRecords()).toEqual([{seq:1,deviceId:v2.deviceId,receipt,attachmentId,text:descriptor}]);
    const row=(await store.load(journalScope(v2)))!;row.timeline[0]!.attachmentId=otherId;await store.save(row);
    await expect((await DurableDmJournal.open(store,v2,false)).messageRecords()).rejects.toThrow();
  });
  it("rejects attachment refs in V1 and unbound attachment refs in V2/V3 outboxes",async()=>{
    for(const s of [scope,{...v2,protocol:3 as const},v2]){
      const journal=await DurableDmJournal.open(new MemoryStore(),s,true),receipt=await journal.begin("send");
      const payload={generation:s.generation,...(s.protocol?{groupId:s.groupId,rosterHash:s.rosterHash}:{}),receipt,bytes:"YQ",attachmentIds:[attachmentId]};
      await expect(journal.ready("send",JSON.stringify(payload),receipt)).rejects.toThrow();
    }
  });
});
