import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DurableDmJournal,
  journalScope,
  type JournalState,
  type JournalStore,
  type Scope,
} from "./native-dm-journal";
class Memory implements JournalStore {
  rows = new Map<string, JournalState>();
  async load(scope: string) {
    return structuredClone(this.rows.get(scope));
  }
  async save(state: JournalState) {
    this.rows.set(state.scope, structuredClone(state));
  }
}
const scope: Scope = {
  protocol: 3,
  ownerId: "owner",
  deviceId: "a".repeat(16),
  conversationId: "group",
  generation: 1,
  groupId: "icmls_" + "1".repeat(32),
  rosterHash: "A".repeat(43),
};
const next: Scope = {
  ...scope,
  generation: 2,
  groupId: "icmls_" + "2".repeat(32),
  rosterHash: "B".repeat(42) + "A",
};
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
const payload = (s: Scope, receipt: string) => ({
  generation: s.generation,
  groupId: s.groupId,
  rosterHash: s.rosterHash,
  receipt,
  bytes: "Y2lwaGVydGV4dA",
});
describe("V3 group journal scope isolation", () => {
  it("never reuses V2 or predecessor V3 pending ciphertext/cache", async () => {
    const db = new Memory();
    const a = await DurableDmJournal.open(db, scope, true);
    const receipt = await a.begin("send");
    const cached = await a.protect("old group", receipt, scope.deviceId);
    await a.ready(
      "send",
      JSON.stringify(payload(scope, receipt)),
      receipt,
      cached,
    );
    const b = await DurableDmJournal.open(db, next, true);
    const v2 = await DurableDmJournal.open(db, { ...scope, protocol: 2 }, true);
    for (const journal of [b, v2]) {
      expect(journal.pendingOutbox).toBeUndefined();
      expect(journal.cursor).toBe(0);
      expect(await journal.messages()).toEqual([]);
    }
    expect(journalScope(scope)).not.toBe(
      journalScope({ ...scope, protocol: 2 }),
    );
    expect((await db.load(journalScope(scope)))?.outbox?.payload).toBe(
      JSON.stringify(payload(scope, receipt)),
    );
  });
  it("rejects all predecessor fields, unbound media references and plaintext in V3 payloads", async () => {
    const db = new Memory();
    const journal = await DurableDmJournal.open(db, next, true);
    const receipt = await journal.begin("send");
    const current = payload(next, receipt);
    for (const invalid of [
      { ...current, generation: 1 },
      { ...current, groupId: scope.groupId },
      { ...current, rosterHash: scope.rosterHash },
      { ...current, attachmentIds: ["A".repeat(43)] },
      { ...current, plaintext: "do not persist" },
    ]) {
      await expect(
        journal.ready("send", JSON.stringify(invalid), receipt),
      ).rejects.toThrow();
      expect(journal.pendingOutbox).toBeUndefined();
    }
    await journal.ready("send", JSON.stringify(current), receipt);
    expect(journal.pendingOutbox?.payload).toBe(JSON.stringify(current));
  });
  it("persists only a canonical async V3 KeyPackage deadline and never attaches it to messages", async () => {
    const db = new Memory(), journal = await DurableDmJournal.open(db, scope, true);
    const receipt = await journal.begin("publishPackage");
    const {receipt: _, ...base} = payload(scope, receipt);
    const signed = {...base, signature: Buffer.alloc(64, 42).toString("base64url")};
    const deadline = "2026-12-27T01:00:00.000Z";
    await expect(journal.ready("publishPackage", JSON.stringify({...signed, packageExpiresAt:"tomorrow"}), receipt)).rejects.toThrow();
    await journal.ready("publishPackage", JSON.stringify({...signed, packageExpiresAt:deadline}), receipt);
    expect((await DurableDmJournal.open(db, scope, false)).pendingOutbox?.payload).toBe(JSON.stringify({...signed,packageExpiresAt:deadline}));
    const v2 = await DurableDmJournal.open(db, {...scope,protocol:2}, true);
    const priorReceipt = await v2.begin("publishPackage");
    await expect(v2.ready("publishPackage", JSON.stringify({...signed,packageExpiresAt:deadline}),priorReceipt)).rejects.toThrow();
    const message = await DurableDmJournal.open(db, next, true);
    const sendReceipt = await message.begin("send");
    await expect(message.ready("send", JSON.stringify({...payload(next,sendReceipt),packageExpiresAt:deadline}),sendReceipt)).rejects.toThrow();
  });
  it("binds one V3 opaque media reference to the encrypted descriptor cache and exact receipt, never V2 or successor state",async()=>{
    const db=new Memory(),journal=await DurableDmJournal.open(db,scope,true),receipt=await journal.begin("send");
    const id=Buffer.alloc(32,12).toString("base64url"),other=Buffer.alloc(32,13).toString("base64url");
    const descriptor="synthetic private descriptor";const cached=await journal.protect(descriptor,receipt,scope.deviceId,id);
    const content={...payload(scope,receipt),attachmentIds:[id]};
    await expect(journal.ready("send",JSON.stringify({...content,attachmentIds:[other]}),receipt,cached)).rejects.toThrow();
    await journal.ready("send",JSON.stringify(content),receipt,cached);
    expect(JSON.stringify(await db.load(journalScope(scope)))).not.toContain(descriptor);
    const event={seq:1,receipt,deviceId:scope.deviceId,kind:"application" as const,bytes:content.bytes,attachmentIds:[id]};
    await expect(journal.acknowledge(1,{...event,attachmentIds:[other]})).rejects.toThrow();
    await journal.acknowledge(1,event);await journal.advanceOwn(event);
    expect(await journal.messages()).toEqual([]);expect((await journal.messageRecords())[0]).toMatchObject({attachmentId:id,text:descriptor});
    for(const s of [next,{...scope,protocol:2 as const}])expect(await (await DurableDmJournal.open(db,s,true)).messageRecords()).toEqual([]);
  });
});

it("decrypts only bounded retained windows, exact records and explicit full-cache export", async () => {
  const db = new Memory();
  const journal = await DurableDmJournal.open(db, scope, true);
  // Real AES-GCM protected cached messages, not hardcoded plaintext fixtures.
  for (let seq = 1; seq <= 105; seq++) {
    const receipt = await journal.begin("receive");
    const cached = await journal.protect("retained-" + seq, receipt, "b".repeat(16));
    await journal.received(seq, receipt, cached);
  }
  expect(journal.retainedMessageCount).toBe(105);
  const reopened = await DurableDmJournal.open(db, scope, false);
  const decrypt = vi.spyOn(crypto.subtle, "decrypt");
  try {
    const latest = await reopened.messageRecords({ limit: 50 });
    expect(latest.map(x=>x.seq)).toEqual(Array.from({length:50},(_,i)=>i+56));
    expect(decrypt).toHaveBeenCalledTimes(50);
    decrypt.mockClear();
    const earlier = await reopened.messageRecords({ limit: 50, before: 56 });
    expect(earlier.map(x=>x.seq)).toEqual(Array.from({length:50},(_,i)=>i+6));
    expect(decrypt).toHaveBeenCalledTimes(50);
    decrypt.mockClear();
    expect(await reopened.messageRecords({ limit: 1, seq: 3 })).toEqual([
      expect.objectContaining({seq:3,text:"retained-3"}),
    ]);
    expect(decrypt).toHaveBeenCalledTimes(1);
    expect(await reopened.messageRecords({ limit: 1, seq: 106 })).toEqual([]);
    await expect(reopened.messageRecords({ limit: 501 })).rejects.toThrow();
    await expect(reopened.messageRecords({ limit: 50, before: 56, seq: 3 })).rejects.toThrow();
    expect(await reopened.messageRecords({ limit: 500 })).toHaveLength(105);
  } finally { decrypt.mockRestore(); }
  await reopened.quarantine();
  await expect(reopened.messageRecords({limit:50})).rejects.toThrow("NATIVE_GENERATION_QUARANTINED");
});
