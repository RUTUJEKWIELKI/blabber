import { describe, expect, it } from "vitest";
import { createNativeHistoryArchive, openNativeHistoryArchive, NATIVE_HISTORY_MAX_ENCRYPTED_BYTES, type NativeHistoryThread } from "./native-history-archive";
import { Encrypter, generateIdentity, identityToRecipient } from "age-encryption";
const owner = "test-owner";
const privateText = "synthetic private conversation text; never uploaded in clear";
const thread = { conversationId: "fixture-chat", generation: 2, groupId: `icmls_${"b".repeat(32)}`, rosterHash: "A".repeat(43),
  messages: [{seq:2, deviceId:"a".repeat(16), text: privateText}, {seq:3, deviceId:"b".repeat(16), text:"Synthetic reply"}] };
const invalid = "NATIVE_HISTORY_ARCHIVE_INVALID";

describe("read-only age encrypted history archive", () => {
  it("round-trips an authenticated, account-bound text snapshot with the actual age hybrid identity", async () => {
    const result = await createNativeHistoryArchive(owner, [thread]);
    expect(result.recoveryKey).toMatch(/^AGE-SECRET-KEY-PQ-1/);
    expect(result.recoveryKey).toHaveLength(77);
    const visible = new TextDecoder().decode(result.ciphertext);
    expect(visible.startsWith("age-encryption.org/v1\n")).toBe(true);
    expect(visible).not.toContain(privateText);
    expect(visible).not.toContain(result.recoveryKey);
    expect(visible).not.toContain(owner);
    const recovered = await openNativeHistoryArchive(owner, result.recoveryKey, result.ciphertext);
    expect(recovered).toMatchObject({format:"incommon:native-history-archive:v1", ownerId: owner, threads:[thread]});
    expect(Object.keys(recovered).sort()).toEqual(["createdAt", "format", "ownerId", "threads"]);
  });
  it("rejects wrong owners, wrong secrets, corrupted bytes, and truncated ciphertext", async () => {
    const result = await createNativeHistoryArchive(owner, [thread]);
    const otherKey = await generateIdentity();
    await expect(openNativeHistoryArchive("other-owner", result.recoveryKey, result.ciphertext)).rejects.toThrow(invalid);
    await expect(openNativeHistoryArchive(owner, otherKey, result.ciphertext)).rejects.toThrow(invalid);
    const corrupt = result.ciphertext.slice(); corrupt[corrupt.length-1]! ^= 1;
    await expect(openNativeHistoryArchive(owner, result.recoveryKey, corrupt)).rejects.toThrow(invalid);
    await expect(openNativeHistoryArchive(owner, result.recoveryKey, result.ciphertext.slice(0,-1))).rejects.toThrow(invalid);
  });
  it("rejects duplicates, unordered sequences, active MLS material and oversized data", async () => {
    await expect(createNativeHistoryArchive(owner, [thread, thread])).rejects.toThrow(invalid);
    await expect(createNativeHistoryArchive(owner, [{...thread,messages:[...thread.messages].reverse()}])).rejects.toThrow(invalid);
    await expect(createNativeHistoryArchive(owner, [{...thread, messages:[{...thread.messages[0]!, leafPrivateKey:"forbidden"}]} as unknown as NativeHistoryThread])).rejects.toThrow(invalid);
    const oversized = { ...thread, messages: Array.from({length: 50}, (_,i)=>({seq:i+1,deviceId:"a".repeat(16),text:"x".repeat(12000)})) };
    await expect(createNativeHistoryArchive(owner,[oversized])).rejects.toThrow(invalid);
    await expect(openNativeHistoryArchive(owner, await generateIdentity(), new Uint8Array(NATIVE_HISTORY_MAX_ENCRYPTED_BYTES+1))).rejects.toThrow(invalid);
  });
  it("refuses authenticated-but-malformed or noncanonical archive payloads rather than interpreting them as live crypto state", async () => {
    const key = await generateIdentity();
    const e = new Encrypter(); e.addRecipient(await identityToRecipient(key));
    const archive = { format:"incommon:native-history-archive:v1",ownerId:owner,createdAt:new Date().toISOString(),threads:[thread] };
    const invalidPayloads = [JSON.stringify({...archive, mlsSecret:"forbidden"}), JSON.stringify(archive,null,2),JSON.stringify({...archive,format:"future-v2"}),JSON.stringify({...archive,threads:[{...thread,messages:[]}]}), '{"format":"incommon:native-history-archive:v1","ownerId":"wrong","ownerId":"test-owner"}'];
    for (const raw of invalidPayloads) await expect(openNativeHistoryArchive(owner,key,await e.encrypt(raw))).rejects.toThrow(invalid);
  });
});
