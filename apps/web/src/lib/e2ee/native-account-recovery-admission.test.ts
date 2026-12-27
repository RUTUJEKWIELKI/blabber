import { createPublicKey, verify, webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateAccountRecoveryKey, importAccountRecoveryKey, NATIVE_RECOVERY_RESET_CONFIRMATION as fresh } from "./native-account-recovery";
const origin="https://example.test";
vi.mock("./native-dm-config", () => ({ nativeApiOrigin: () => "https://example.test", nativeProductionDmBuild: true, nativeHostedBuild:false }));
vi.mock("@/lib/server-url", () => ({getServerOrigin: () => "https://example.test"}));
vi.mock("@/lib/step-up", () => ({requestStepUp: vi.fn()}));
vi.mock("./pilot-config", () => ({pilotRuntimeAvailable:async()=>true}));
vi.mock("@wireapp/core-crypto", () => ({CipherSuite:{Mls128Dhkemx25519Aes128gcmSha256Ed25519:1}}));
import { readNativeRecoveryStatus, resetNativeAccountRecovery, setupOrCheckNativeDevice, validateNativeRecoverySetup } from "./native-device-management";

const api=vi.fn(), open=vi.fn();
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("crypto",webcrypto); vi.stubGlobal("isSecureContext",true);
  vi.stubGlobal("navigator",{ storage:{getDirectory:vi.fn()}, locks:{request:(_id:unknown,_opts:unknown,run:(lock:object)=>unknown)=>run({})}});
  vi.stubGlobal("indexedDB",{open}); vi.stubGlobal("fetch",api);
});
afterEach(()=>vi.unstubAllGlobals());
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
describe("account key enrollment preflight",()=>{
  it("rejects another account's file before creating a challenge, local record, or Wire store", async()=>{
    const [a,b]=await Promise.all([generateAccountRecoveryKey(),generateAccountRecoveryKey()]);
    api.mockResolvedValueOnce(response({required:true,configured:true,publicKey:a.credential.publicKey}));
    await expect(setupOrCheckNativeDevice("alice","enroll",b.credential)).rejects.toThrow("NATIVE_RECOVERY_WRONG_ACCOUNT");
    expect(open).not.toHaveBeenCalled();
    expect(api).toHaveBeenCalledTimes(1); expect(api.mock.calls[0]![0]).toBe(origin+"/api/secure-messages/mls/device/recovery-status");
    expect(api.mock.calls[0]![1]).toMatchObject({method:"POST",credentials:"include",redirect:"error",cache:"no-store",body:'{"expectedOwnerId":"alice"}'});
  });
  it("does not allow a new browser to bootstrap a different root for a legacy account or omit required proof",async()=>{
    const a=await generateAccountRecoveryKey();
    const status={required:true,configured:false,publicKey:null};
    api.mockResolvedValueOnce(response(status));
    await expect(setupOrCheckNativeDevice("alice","enroll",await importAccountRecoveryKey(a.backup))).rejects.toThrow("NATIVE_RECOVERY_NEW_KEY_REQUIRED");
    api.mockResolvedValueOnce(response(status));
    await expect(setupOrCheckNativeDevice("alice","enroll")).rejects.toThrow("NATIVE_RECOVERY_REQUIRED");
    api.mockResolvedValueOnce(response(status)).mockResolvedValueOnce(response({credentialState:"candidate",devices:[
      {id:"0123456789abcdef",createdAt:"2026-01-01T00:00:00.000Z",revokedAt:null}]}));
    await expect(setupOrCheckNativeDevice("alice","enroll",a.credential)).rejects.toThrow("NATIVE_RECOVERY_EXISTING_DEVICE_REQUIRED");
    expect(open).not.toHaveBeenCalled();
  });
  it("legacy ready-device checks work without persistent file access; mismatched status cannot grant enrollment",async()=>{
    api.mockResolvedValueOnce(response({required:true,configured:true,publicKey:null}));
    await expect(readNativeRecoveryStatus("alice")).rejects.toThrow();
    api.mockResolvedValueOnce(response({required:true,configured:false,publicKey:null}));
    await expect(validateNativeRecoverySetup("alice","check")).resolves.toBeUndefined();
  });
});


describe("explicit start fresh with a new owner-held file", () => {
  const challenge = (publicKey:string) => ({
    challengeId:Buffer.alloc(32,9).toString("base64url"),expectedOwnerId:"alice",accountUuid:"11111111-2222-4333-8444-555555555555",
    origin,expiresAt:new Date(Date.now()+110_000).toISOString(),version:4,publicKey,confirmation:fresh,
  });
  it("only sends the new public key and fresh reset proof; verifies the agreed new version, never erases a local vault",async()=>{
    const k=await generateAccountRecoveryKey(), c=challenge(k.credential.publicKey);
    const success={reset:true,publicKey:c.publicKey,version:c.version,revokedDevices:3};
    api.mockResolvedValueOnce(response(c)).mockResolvedValueOnce(response(success));
    await expect(resetNativeAccountRecovery("alice",k.credential,fresh)).resolves.toEqual(success);
    const first=JSON.parse(api.mock.calls[0]![1].body),last=JSON.parse(api.mock.calls[1]![1].body);
    expect(first).toEqual({expectedOwnerId:"alice",publicKey:c.publicKey,confirmation:fresh});
    expect(last).toEqual({expectedOwnerId:"alice",challengeId:c.challengeId,proof:expect.any(String),confirmation:fresh});
    const bytes=Buffer.from(c.publicKey,"base64url"),pub=createPublicKey({format:"jwk",key:{kty:"EC",crv:"P-256",x:bytes.subarray(1,33).toString("base64url"),y:bytes.subarray(33).toString("base64url")}});
    expect(verify("sha256",Buffer.from(JSON.stringify(["incommon:native-account-recovery-reset:v1",fresh,origin,c.expectedOwnerId,c.accountUuid,
      c.challengeId,c.expiresAt,c.version,c.publicKey])),{key:pub,dsaEncoding:"ieee-p1363"},Buffer.from(last.proof,"base64url"))).toBe(true);
    expect(JSON.stringify([...api.mock.calls].map(c=>c[1].body))).not.toContain(k.backup.split(".")[2]);
    expect(open).not.toHaveBeenCalled();
  });
  it("refuses imported credentials, absent explicit confirmation, cancellation or rebound challenge, without a destructive request",async()=>{
    const k=await generateAccountRecoveryKey(), imported=await importAccountRecoveryKey(k.backup);
    await expect(resetNativeAccountRecovery("alice", imported, fresh)).rejects.toThrow("NATIVE_RECOVERY_NEW_KEY_REQUIRED");
    await expect(resetNativeAccountRecovery("alice",k.credential,"other" as typeof fresh)).rejects.toThrow("NATIVE_RECOVERY_RESET_UNAVAILABLE");
    await expect(resetNativeAccountRecovery("alice",k.credential,fresh,AbortSignal.abort())).rejects.toThrow();
    expect(api).not.toHaveBeenCalled();
    for(const override of [{expectedOwnerId:"bob"},{origin:"https://other.invalid"},{version:129},{expiresAt:new Date(0).toISOString()}]){
      api.mockResolvedValueOnce(response({...challenge(k.credential.publicKey),...override}));
      await expect(resetNativeAccountRecovery("alice",k.credential,fresh)).rejects.toThrow();
    }
    expect(api.mock.calls.every(c=>c[0].endsWith("/recovery-reset-challenge"))).toBe(true);
  });
  it("never automatically retries final reset or claims success for the wrong generation", async()=>{
    const k=await generateAccountRecoveryKey(), c=challenge(k.credential.publicKey);
    api.mockResolvedValueOnce(response(c)).mockResolvedValueOnce(response({error:"step_up_required"},403));
    await expect(resetNativeAccountRecovery("alice",k.credential,fresh)).rejects.toThrow();
    expect(api.mock.calls.filter(c=>c[0].endsWith("/recovery-reset-complete"))).toHaveLength(1);
    api.mockResolvedValueOnce(response(c)).mockResolvedValueOnce(response({reset:true,publicKey:c.publicKey,version:c.version+1,revokedDevices:1}));
    await expect(resetNativeAccountRecovery("alice",k.credential,fresh)).rejects.toThrow("NATIVE_RECOVERY_RESET_NOT_ACKNOWLEDGED");
  });
});
