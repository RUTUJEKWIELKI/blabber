import {webcrypto} from "node:crypto";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {withNativeDevice, type DeviceRecord} from "./native-dm-device.mjs";

const fx=vi.hoisted(()=>({vault:vi.fn(),engine:vi.fn(),document:vi.fn()}));
vi.mock("./native-dm-config",()=>({nativeHostedBuild:true,nativeProductionDmBuild:true,nativeHostedDocumentAllowed:fx.document}));
vi.mock("./native-storage-open",()=>({openNativeStorage:fx.vault}));
vi.mock("@wireapp/core-crypto",()=>({
  CipherSuite:{Mls128Dhkemx25519Aes128gcmSha256Ed25519:1}, CredentialType:{Basic:1},SignatureScheme:{Ed25519:1},
  DatabaseKey:{create:()=>({uniffiDestroy(){}})},Database:{open:()=>({uniffiDestroy(){}})},
  initWasmModule:async()=>{},CoreCrypto:{new:fx.engine},ClientId:{create:vi.fn()},Uuid:{create:vi.fn()},DeviceId:{fromHexString:vi.fn()},
}));
type TestRecord=DeviceRecord & {bindingKey:CryptoKey;wrapKey:CryptoKey;wrapped:ArrayBuffer;iv:Uint8Array<ArrayBuffer>;state:"ready"|"pending";trustProfile?:string};
let stored:TestRecord;
let writes=0, completeValid=true,localKeyMatches=true,challengeExpired=false;
const ownerId="owner", now=()=>new Date(Date.now()+60_000).toISOString();
beforeEach(async()=>{
  vi.resetAllMocks();vi.stubGlobal("crypto",webcrypto);vi.stubGlobal("isSecureContext",true);wireshim();
  vi.stubGlobal("indexedDB",{});vi.stubGlobal("navigator",{locks:{request:async (_n:unknown,_o:unknown,run:(lock:object)=>unknown)=>run({})}});
  const keys=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  vi.stubGlobal("CryptoKey",Object.getPrototypeOf(keys.privateKey).constructor);
  const wrapKey=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  const iv=crypto.getRandomValues(new Uint8Array(12));const deviceId="0123456789abcdef",accountUuid="11111111-2222-4333-8444-555555555555",origin=location.origin;
  const aad=JSON.stringify(["incommon:native-mls-local-keystore:v1",origin,ownerId,accountUuid,deviceId]);
  stored={origin,expectedOwnerId:ownerId,deviceId,accountUuid,bindingKey:keys.privateKey,wrapKey,iv,
    wrapped:await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:new TextEncoder().encode(aad)},wrapKey,crypto.getRandomValues(new Uint8Array(32))),
    mlsPublicKey:Buffer.alloc(32,3).toString("base64url"),bindingPublicKey:Buffer.from(await crypto.subtle.exportKey("raw",keys.publicKey)).toString("base64url"),state:"ready"};
  writes=0;completeValid=true;localKeyMatches=true;challengeExpired=false;fx.document.mockReturnValue(true);
  fx.vault.mockResolvedValue({close(){},transaction:()=>{
    const tx:{oncomplete?:()=>void;objectStore?:()=>unknown}={};
    tx.objectStore=()=>({
      get:()=>{queueMicrotask(()=>tx.oncomplete!());return {result:{...stored}}},
      put:(record:TestRecord)=>{writes++;stored={...record};queueMicrotask(()=>tx.oncomplete!());return {};},
    });return tx;
  }});
});
function wireshim(){
  const local={
    type:async()=>1,cipherSuite:async()=>1,signatureScheme:async()=>1,
    clientId:async()=>({deserialize:async()=>({userId:{asyncToString:async()=>stored.accountUuid},deviceId:{toHexString:async()=>stored.deviceId},domain:new URL(stored.origin).hostname})}),
    uniffiDestroy(){},
  };
  fx.engine.mockResolvedValue({transaction:(fn:(ctx:unknown)=>unknown)=>fn({mlsInit:vi.fn()}),getCredentials:()=>[local],
    publicKey:async()=>localKeyMatches ? Buffer.from(stored.mlsPublicKey,"base64url") : Buffer.alloc(32,9),uniffiDestroy(){}});
}
const run=(trustProfile?:"tofu-v1",resumePendingDeviceId?:string)=>withNativeDevice({
  mode:"check",ownerId,trustProfile,resumePendingDeviceId,challenge:async body=>({...body, origin:stored.origin,bindingPublicKey:stored.bindingPublicKey,
    deviceId:stored.deviceId,accountUuid:stored.accountUuid,expiresAt:challengeExpired ? new Date(0).toISOString() : now(),challengeId:Buffer.alloc(32,1).toString("base64url")}),
  complete:async()=>({accountUuid:stored.accountUuid,deviceId:stored.deviceId,mlsPublicKey:stored.mlsPublicKey,bindingAuthenticated:completeValid,credentialState:"candidate"}),
},async()=>true);
afterEach(()=>vi.unstubAllGlobals());
describe("the local first-contact policy belongs to one proven browser",()=>{
  it("never enables itself from an ordinary check; explicit activation survives later checks",async()=>{
    await expect(run()).resolves.toBe(true);expect(writes).toBe(0);
    await expect(run("tofu-v1")).resolves.toBe(true);expect(writes).toBe(1);expect(stored.trustProfile).toBe("tofu-v1");
    await expect(run()).resolves.toBe(true);expect(writes).toBe(1);
  });
  it("cannot remember policy from an unsuccessful possession check or an unapproved document",async()=>{
    completeValid=false;await expect(run("tofu-v1")).rejects.toThrow("Enrollment not acknowledged");
    expect(writes).toBe(0);fx.document.mockReturnValue(false);
    await expect(run("tofu-v1")).rejects.toThrow();expect(writes).toBe(0);
  });
});

describe("finishing an interrupted, already committed browser enrollment",()=>{
  it("only the manually selected pending device is repaired; no enrollment, recovery root or trust change",async()=>{
    stored.state="pending"; const original={...stored};
    await expect(run()).rejects.toThrow("incomplete");
    await expect(run(undefined,"aaaaaaaaaaaaaaaa")).rejects.toThrow("incomplete");
    await expect(run("tofu-v1",stored.deviceId)).rejects.toThrow("recovery unavailable");
    expect(writes).toBe(0);
    await expect(run(undefined,stored.deviceId)).resolves.toBe(true);
    expect(writes).toBe(1);expect(stored).toEqual({...original,state:"ready"});expect(stored.trustProfile).toBeUndefined();
    await expect(run(undefined,stored.deviceId)).rejects.toThrow("incomplete");
    await expect(run()).resolves.toBe(true);expect(writes).toBe(1);
  });
  it("keeps local keys pending if the live check expires or is rejected, the MLS store differs, or the document is not isolated",async()=>{
    stored.state="pending"; const original={...stored};
    challengeExpired=true;
    await expect(run(undefined,stored.deviceId)).rejects.toThrow("Challenge expired");
    challengeExpired=false;completeValid=false;
    await expect(run(undefined,stored.deviceId)).rejects.toThrow("Enrollment not acknowledged");
    completeValid=true;localKeyMatches=false;
    await expect(run(undefined,stored.deviceId)).rejects.toThrow("Local MLS signing key changed");
    fx.document.mockReturnValue(false);
    await expect(run(undefined,stored.deviceId)).rejects.toThrow("Pending device recovery unavailable");
    expect(stored).toEqual(original);expect(writes).toBe(0);
  });
});
