import {beforeEach,describe,it,expect,vi} from "vitest";
import type {MatrixClient} from "matrix-js-sdk";
import {encodeRecoveryKey} from "matrix-js-sdk/lib/crypto-api/recovery-key.js";
import {makeRecovery} from "./recovery";
const bytes=Uint8Array.from({length:32},(_,i)=>i+2);
const encoded=encodeRecoveryKey(bytes)!;
function fixture(){
 const rc=makeRecovery("scope");
 const info={name:"",passphrase:{algorithm:"m.pbkdf2" as const,iterations:100000,salt:"test-only"},algorithm:"m.secret_storage.v1.aes-hmac-sha2",iv:"test-iv",mac:"test-mac"};
 const remote:{id:string|null;backup:null|{version:string};stored:boolean}={id:null,backup:null,stored:false};
 const api={
   userHasCrossSigningKeys:vi.fn(async()=>true),getCrossSigningStatus:vi.fn(async()=>({publicKeysOnDevice:true,privateKeysCachedLocally:{masterKey:true,selfSigningKey:true,userSigningKey:true}})),
   getUserVerificationStatus:vi.fn(async()=>({isCrossSigningVerified:()=>true,needsUserApproval:false})),
   getDeviceVerificationStatus:vi.fn(async()=>({signedByOwner:true,crossSigningVerified:true,blocked:false})),
   createRecoveryKeyFromPassphrase:vi.fn(async()=>({privateKey:bytes.slice(),encodedPrivateKey:encoded})),
   isKeyBackupTrusted:vi.fn(async()=>({trusted:true,matchesDecryptionKey:true})),
   bootstrapSecretStorage:vi.fn(async(opts:{createSecretStorageKey:()=>Promise<{privateKey:Uint8Array<ArrayBuffer>}>;setupNewKeyBackup:boolean})=>{
     const fresh=await opts.createSecretStorageKey();remote.id="key1";remote.backup={version:"1"};remote.stored=true;
     rc.cryptoCallbacks.cacheSecretStorageKey!("key1",info,fresh.privateKey);
   }),
   bootstrapCrossSigning:vi.fn(async()=>{}),loadSessionBackupPrivateKeyFromSecretStorage:vi.fn(async()=>{}),
   checkKeyBackupAndEnable:vi.fn(async()=>({trustInfo:{matchesDecryptionKey:true,trusted:true},backupInfo:{version:"1"}})),
   restoreKeyBackup:vi.fn(async()=>({total:3,imported:2})),
 };
 const ss={
   getDefaultKeyId:async()=>remote.id,getKey:async()=>[remote.id,info],
   checkKey:vi.fn(async(b:Uint8Array)=>b.length===bytes.length && b.every((v,i)=>v===bytes[i])),
   isStored:async()=>remote.stored && remote.id?{[remote.id]:info}:null,
 };
 const c={getCrypto:()=>api,getUserId:()=>"@test:local.test",getDeviceId:()=>"DEVICE",secretStorage:ss,
   http:{authedRequest:async(_method:string,path:string)=>{const value=path==="/room_keys/version"?remote.backup:(remote.id?{key:remote.id}:null); if(!value)throw Object.assign(new Error(),{errcode:"M_NOT_FOUND"});return value;}}} as unknown as MatrixClient;
 const existing=()=>{remote.id="key1";remote.backup={version:"1"};remote.stored=true};
 return {rc,c,existing,info,api,remote,ss};
}
beforeEach(()=>localStorage.clear());
describe("Matrix recovery lifecycle",()=>{
 it("prepares a downloadable key locally without configuring a backup",async()=>{const {rc,c,api}=fixture();expect(await rc.setup(c)).toBe(encoded);expect(await rc.setup(c)).toBe(encoded);expect(api.createRecoveryKeyFromPassphrase).toHaveBeenCalledTimes(1);expect(api.bootstrapSecretStorage).not.toHaveBeenCalled();expect(await rc.status(c)).toEqual({hasKey:false,hasBackup:false,ready:false,confirmed:false});});
 it("never activates until the same open device confirms saving its prepared key",async()=>{const {rc,c,api}=fixture();await expect(rc.acknowledgeSaved(c)).rejects.toThrow("recovery-unavailable");expect(api.bootstrapSecretStorage).not.toHaveBeenCalled();await rc.setup(c);rc.close();await expect(rc.acknowledgeSaved(c)).rejects.toThrow();expect(api.bootstrapSecretStorage).not.toHaveBeenCalled();});
 it("confirms only the active recovery key and backup version; never stores key material in localStorage",async()=>{const {rc,c,remote}=fixture();await rc.setup(c);await rc.acknowledgeSaved(c);expect((await rc.status(c)).confirmed).toBe(true);expect(JSON.stringify(localStorage)).not.toContain(encoded);expect(JSON.stringify(localStorage)).toContain("key1");remote.backup={version:"2"};expect((await rc.status(c)).confirmed).toBe(false);});
 it("does not accept stale local confirmation after device or backup trust changes",async()=>{const {rc,c,api}=fixture();await rc.setup(c);await rc.acknowledgeSaved(c);expect((await rc.status(c)).confirmed).toBe(true);api.isKeyBackupTrusted.mockResolvedValue({trusted:true,matchesDecryptionKey:false});expect((await rc.status(c)).confirmed).toBe(false);api.isKeyBackupTrusted.mockResolvedValue({trusted:true,matchesDecryptionKey:true});api.getDeviceVerificationStatus.mockResolvedValue({signedByOwner:false,crossSigningVerified:false,blocked:true});expect((await rc.status(c)).confirmed).toBe(false);});
 it("fails closed when another device configured recovery between generation and acknowledgement",async()=>{const {rc,c,existing,api,ss}=fixture();await rc.setup(c);existing();ss.checkKey.mockResolvedValue(false);await expect(rc.acknowledgeSaved(c)).rejects.toThrow("recovery-exists");expect(api.bootstrapSecretStorage).not.toHaveBeenCalled();});
 it("does not replace existing secret storage",async()=>{const {rc,c,existing,api}=fixture();existing();await expect(rc.setup(c)).rejects.toThrow("recovery-exists");expect(api.createRecoveryKeyFromPassphrase).not.toHaveBeenCalled();});
 it("rejects a bad recovery code before restoring or updating identity",async()=>{const {rc,c,existing,api}=fixture();existing();await expect(rc.restore(c,"not a real key")).rejects.toThrow("invalid-recovery-key");await expect(rc.restore(c,encodeRecoveryKey(new Uint8Array(32))!)).rejects.toThrow("invalid-recovery-key");expect(api.bootstrapCrossSigning).not.toHaveBeenCalled();expect(api.restoreKeyBackup).not.toHaveBeenCalled();});
 it("refuses key descriptions that lack a MAC",async()=>{const {rc,c,existing,info,ss}=fixture();existing();info.mac="";await expect(rc.restore(c,encoded)).rejects.toThrow("recovery-unavailable");expect(ss.checkKey).not.toHaveBeenCalled();});
 it("does not release secret-storage key bytes to SDK outside an active user operation",async()=>{const {rc,c,info}=fixture();await rc.setup(c);expect(await rc.cryptoCallbacks.getSecretStorageKey!({keys:{key1:info}},"m.megolm_backup.v1")).toBeNull();await rc.acknowledgeSaved(c);expect(await rc.cryptoCallbacks.getSecretStorageKey!({keys:{key1:info}},"m.cross_signing.master")).toBeNull();});
 it("restores keys against a device-scoped authenticated backup and remembers this device only",async()=>{const {rc,c,existing}=fixture();existing();expect((await rc.status(c)).confirmed).toBe(false);expect(await rc.restore(c,encoded)).toEqual({total:3,imported:2});expect((await rc.status(c)).confirmed).toBe(true);expect((await makeRecovery("another-scope").status(c)).confirmed).toBe(false);});
 it("enables optional restored-history inspection only after a positive import on this device and exact trusted version",async()=>{const {rc,c,existing,api,remote}=fixture();existing();expect(await rc.hasRestored(c)).toBe(false);api.restoreKeyBackup.mockResolvedValueOnce({total:1,imported:0});await rc.restore(c,encoded);expect((await rc.status(c)).confirmed).toBe(true);expect(await rc.hasRestored(c)).toBe(false);await rc.restore(c,encoded);expect(await rc.hasRestored(c)).toBe(true);expect(await makeRecovery("scope").hasRestored(c)).toBe(true);expect(await makeRecovery("different").hasRestored(c)).toBe(false);remote.backup={version:"2"};expect(await rc.hasRestored(c)).toBe(false);});
 it("does not import an unauthenticated backup",async()=>{const {rc,c,existing,api}=fixture();existing();api.checkKeyBackupAndEnable.mockResolvedValue({backupInfo:{version:"1"},trustInfo:{trusted:true,matchesDecryptionKey:false}});await expect(rc.restore(c,encoded)).rejects.toThrow();expect(api.restoreKeyBackup).not.toHaveBeenCalled();});
 it("refuses enrollment when the owner identity requires approval even if private keys are cached",async()=>{
   const {rc,c,api}=fixture();
   api.getUserVerificationStatus.mockResolvedValue({isCrossSigningVerified:()=>true,needsUserApproval:true});
   await expect(rc.setup(c)).rejects.toThrow("recovery-unavailable");
   expect(api.createRecoveryKeyFromPassphrase).not.toHaveBeenCalled();
   expect(api.bootstrapSecretStorage).not.toHaveBeenCalled();
 });
 it("refuses a previously prepared enrollment after the device loses verified status",async()=>{
   const {rc,c,api}=fixture(); await rc.setup(c);
   api.getDeviceVerificationStatus.mockResolvedValue({signedByOwner:true,crossSigningVerified:false,blocked:false});
   await expect(rc.acknowledgeSaved(c)).rejects.toThrow("recovery-unavailable");
   expect(api.bootstrapSecretStorage).not.toHaveBeenCalled();
 });
 it("does not continue loading or enabling server backup after the session closes during restore",async()=>{
   const {rc,c,existing,api}=fixture(); existing();
   let finish!: () => void;
   api.bootstrapCrossSigning.mockImplementationOnce(()=>new Promise<void>(r=>{finish=r;}));
   const restoring=rc.restore(c,encoded);
   await vi.waitFor(()=>expect(api.bootstrapCrossSigning).toHaveBeenCalledOnce());
   rc.close(); finish();
   await expect(restoring).rejects.toThrow("recovery-unavailable");
   expect(api.loadSessionBackupPrivateKeyFromSecretStorage).not.toHaveBeenCalled();
   expect(api.restoreKeyBackup).not.toHaveBeenCalled();expect(localStorage.length).toBe(0);
 });
 it("never resets or deletes old backup data in password-pilot mode",async()=>{const {rc,c,api}=fixture();await expect(rc.reset(c,"not-used",true)).rejects.toThrow("reset-blocked");for(const p of ["/_matrix/client/v3/room_keys/version/1","/_matrix/client/v3/room_keys/keys"])expect(()=>rc.guard(new URL("https://hs.test"+p),{method:"DELETE"})).toThrow("reset-blocked");expect(api.bootstrapSecretStorage).not.toHaveBeenCalled();});
});
