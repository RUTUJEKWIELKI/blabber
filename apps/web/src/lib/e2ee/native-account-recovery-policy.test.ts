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
type TestRecord=DeviceRecord & {bindingKey:CryptoKey;wrapKey:CryptoKey;wrapped:ArrayBuffer;iv:Uint8Array<ArrayBuffer>;state:"ready";trustProfile?:string};
let stored:TestRecord;
let writes=0, completeValid=true;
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
  writes=0;completeValid=true;fx.document.mockReturnValue(true);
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
    publicKey:async()=>Buffer.from(stored.mlsPublicKey,"base64url"),uniffiDestroy(){}});
}
const run=(trustProfile?:"tofu-v1")=>withNativeDevice({
  mode:"check",ownerId,trustProfile,challenge:async body=>({...body, origin:stored.origin,bindingPublicKey:stored.bindingPublicKey,
    deviceId:stored.deviceId,accountUuid:stored.accountUuid,expiresAt:now(),challengeId:Buffer.alloc(32,1).toString("base64url")}),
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
