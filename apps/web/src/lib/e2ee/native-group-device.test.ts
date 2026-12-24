import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withNativeDevice, withNativeGroupDevice } from "./native-dm-device.mjs";

const mock = vi.hoisted(() => ({ init: vi.fn() }));
vi.mock("@wireapp/core-crypto", () => ({
  CipherSuite: { Mls128Dhkemx25519Aes128gcmSha256Ed25519: 1 },
  initWasmModule: mock.init,
}));
const ownerId = "owner_fixture";
const conversationId = "conversation_fixture";
const deviceId = "abcdef0123456789";
const accountUuid = "11111111-2222-4333-8444-555555555555";
let record: Record<string, unknown> | undefined;
let keys: CryptoKeyPair;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  keys = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  vi.stubGlobal("CryptoKey", Object.getPrototypeOf(keys.privateKey).constructor);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", {locks:{request:async (_:string,options:object,fn:(lock:object)=>Promise<unknown>)=>{
    expect(options).toEqual({ifAvailable:true}); return fn({});
  }}});
  record = {
    origin: location.origin, expectedOwnerId:ownerId, accountUuid, deviceId,
    bindingPublicKey:Buffer.from(await crypto.subtle.exportKey("raw",keys.publicKey)).toString("base64url"),
    mlsPublicKey:Buffer.alloc(32,8).toString("base64url"), bindingKey:keys.privateKey, state:"ready",
  };
  // Only vault admission is under test here. Separate Chromium acceptance uses
  // actual IndexedDB, Web Locks, Wire WASM and authenticated backend.
  vi.stubGlobal("indexedDB", {
    open:()=>{
      const request:Record<string,unknown> = {result:{
        close(){},
        transaction(){
          const tx:Record<string,unknown> = {objectStore:()=>({get:(key:string)=>{
            expect(key).toBe(ownerId);
            queueMicrotask(() => (tx.oncomplete as ()=>void)());
            return {result:record};
          }})};
          return tx;
        }
      }};
      queueMicrotask(() => (request.onsuccess as ()=>void)());
      return request;
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

function callbacks() {
  const challenge = vi.fn(async (body:object) => ({
    ...body, origin:location.origin,
    challengeId:Buffer.alloc(32,7).toString("base64url"),
    expiresAt:new Date(Date.now()+60_000).toISOString(),
  }));
  const execute = vi.fn(async (body:object) => {
    const input=body as {expectedOwnerId:string;deviceId:string;conversationId:string;action:string;payloadDigest:string;challengeId:string;signature:string;payload:string};
    const offer=await challenge.mock.results[0]!.value;
    expect(input.action).toBe("status");
    expect(input.payload).toBe("{}");
    expect(input.payloadDigest).toBe(Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(input.payload))).toString("base64url"));
    const transcript = JSON.stringify(["incommon:native-mls-operation:v3","status",location.origin,ownerId,offer.challengeId,deviceId,conversationId,offer.expiresAt,input.payloadDigest]);
    expect(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},keys.publicKey,Buffer.from(input.signature,"base64url"),new TextEncoder().encode(transcript))).toBe(true);
    // Deliberately swap the expected registered MLS signing public key.
    return {conversationId,caller:{...record,mlsPublicKey:Buffer.alloc(32,9).toString("base64url")}};
  });
  return {challenge,execute};
}

describe("scoped V3 device admission before local crypto", () => {
  it("signs exact current status and rejects mismatched caller before opening Wire", async () => {
    const api=callbacks(), use=vi.fn();
    await expect(withNativeGroupDevice({ownerId,conversationId,...api},use)).rejects.toThrow("Scoped live device acknowledgement mismatch");
    expect(api.challenge).toHaveBeenCalledTimes(1);
    expect(api.execute).toHaveBeenCalledTimes(1);
    expect(mock.init).not.toHaveBeenCalled();
    expect(use).not.toHaveBeenCalled();
  });
  it("rejects a challenge for a different conversation without signing or using SDK", async () => {
    const api=callbacks(), use=vi.fn();
    const issue=api.challenge;
    api.challenge=vi.fn(async body=>({...await issue(body),conversationId:"other"}));
    await expect(withNativeGroupDevice({ownerId,conversationId,...api},use)).rejects.toThrow("Native operation challenge mismatch");
    expect(api.execute).not.toHaveBeenCalled();
    expect(mock.init).not.toHaveBeenCalled();
  });
  it("never provisions a missing or incomplete local identity", async () => {
    for (const local of [undefined,{...record,state:"pending"}]) {
      record=local;
      const api=callbacks(),use=vi.fn();
      await expect(withNativeGroupDevice({ownerId,conversationId,...api},use)).rejects.toThrow("Local device missing or incomplete");
      expect(api.challenge).not.toHaveBeenCalled();
      expect(api.execute).not.toHaveBeenCalled();
      expect(mock.init).not.toHaveBeenCalled();
    }
  });
  it("does not allow general device callers to opt out of standalone proof",()=>{
    expect(()=>withNativeDevice({mode:"scoped-v3" as "check",ownerId,challenge:vi.fn(),complete:vi.fn()},vi.fn())).toThrow("Invalid device operation");
  });
});
