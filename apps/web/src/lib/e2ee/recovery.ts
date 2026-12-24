import { Method, type MatrixClient } from "matrix-js-sdk";
import type { CryptoCallbacks, GeneratedSecretStorageKey } from "matrix-js-sdk/lib/crypto-api/index.js";
import type { KeyBackupInfo } from "matrix-js-sdk/lib/crypto-api/keybackup.js";
import { decodeRecoveryKey } from "matrix-js-sdk/lib/crypto-api/recovery-key.js";

const STORAGE = "m.secret_storage.v1.aes-hmac-sha2";
const cross = ["m.cross_signing.master","m.cross_signing.self_signing","m.cross_signing.user_signing"] as const;
const secrets = [...cross,"m.megolm_backup.v1"] as const;
const denied = (code = "recovery-unavailable"): never => {throw new Error(code)};
const codes = new Set(["recovery-unavailable","recovery-exists","invalid-recovery-key","reset-blocked","device-busy"]);
export interface RecoveryStatus { hasKey:boolean; hasBackup:boolean; ready:boolean; confirmed:boolean }
export interface RecoveryResult { imported:number; total:number }
function cryptoApi(c:MatrixClient){return c.getCrypto() ?? denied()}
async function getOrAbsent<T>(c:MatrixClient,path:string): Promise<T|null> {
  try{return await c.http.authedRequest<T>(Method.Get,path)}
  catch(e){if((e as {errcode?:string})?.errcode==="M_NOT_FOUND")return null;throw e}
}
async function remote(c:MatrixClient) {
  const who=c.getUserId();if(!who)denied();
  const [pointer,backup]=await Promise.all([
    getOrAbsent<{key?:string}>(c,"/user/"+encodeURIComponent(who!)+"/account_data/m.secret_storage.default_key"),
    getOrAbsent<KeyBackupInfo>(c,"/room_keys/version")
  ]);
  if((pointer && Object.keys(pointer).length && (typeof pointer.key !== "string" || !pointer.key)) ||
      (backup && (typeof backup.version!=="string" || !backup.version)))denied();
  return {id:pointer?.key??null,backup};
}
function localMarker(ns:string,c:MatrixClient){return ns+"-recovery-ack-"+c.getDeviceId()}
function marker(id:string,version:string){return JSON.stringify([id,version])}
/** No passive key cache: the SDK may request ONLY this operation's default key, for four known secret names. */
export function makeRecovery(namespace:string) {
  let closed=false,busy=false;
  let prepared:GeneratedSecretStorageKey|undefined;
  let usable:{id?:string;bytes:Uint8Array<ArrayBuffer>;enrolling:boolean}|undefined;
  const alive=()=>{if(closed)denied()};
  function wipePrepared(){prepared?.privateKey.fill(0);prepared=undefined}
  async function operation<T>(fn:()=>Promise<T>):Promise<T> {
    alive();if(busy)denied("device-busy");busy=true;
    try{const x=await fn();alive();return x}
    catch(e){throw new Error(e instanceof Error && codes.has(e.message)?e.message:"recovery-unavailable")}
    finally{usable?.bytes.fill(0);usable=undefined;busy=false;if(closed)wipePrepared()}
  }
  const cryptoCallbacks:CryptoCallbacks={
    getSecretStorageKey:async({keys},name)=>{
      if(closed||!usable?.id||!secrets.some(s=>s===name)||!Object.hasOwn(keys,usable.id))return null;
      return [usable.id,usable.bytes.slice()];
    },
    cacheSecretStorageKey:(id,info,key)=>{
      if(!closed && usable?.enrolling && !usable.id && info.algorithm===STORAGE && key.length===usable.bytes.length &&
          usable.bytes.every((v,i)=>v===key[i]))usable.id=id;
    },
  };
  async function userCanEnroll(c:MatrixClient){
    const api=cryptoApi(c), keys=(await api.getCrossSigningStatus()).privateKeysCachedLocally;
    const self=c.getUserId(); const device=c.getDeviceId();
    if(!self||!device) return denied();
    const [dev,owner]=await Promise.all([api.getDeviceVerificationStatus(self,device),api.getUserVerificationStatus(self)]);
    if(!keys.masterKey||!keys.selfSigningKey||!keys.userSigningKey || !dev?.signedByOwner || !dev.crossSigningVerified ||
        dev.blocked || !owner.isCrossSigningVerified() || owner.needsUserApproval)denied();
  }
  async function status(c:MatrixClient,requireRestore=false):Promise<RecoveryStatus>{
    alive();
    try{
      const {id,backup}=await remote(c);
      let ready=false;
      if(id && backup?.version){
        const all=await Promise.all(secrets.map(s=>c.secretStorage.isStored(s)));
        ready=all.every(k=>k && Object.hasOwn(k,id));
      }
      const match=!!(ready && id && backup?.version && localStorage.getItem(localMarker(namespace,c))===marker(id,backup.version) && (!requireRestore || localStorage.getItem(localMarker(namespace,c)+"-restored")===marker(id,backup.version)));
      let confirmed=false;
      if(match && backup) {
        const api=cryptoApi(c),self=c.getUserId()!,did=c.getDeviceId()!;
        const [owner,dev,trust]=await Promise.all([api.getUserVerificationStatus(self),api.getDeviceVerificationStatus(self,did),api.isKeyBackupTrusted(backup)]);
        confirmed=!!(owner.isCrossSigningVerified() && !owner.needsUserApproval && dev?.signedByOwner &&
          dev.crossSigningVerified && !dev.blocked && trust.trusted && trust.matchesDecryptionKey);
      }
      alive();return {hasKey:!!id,hasBackup:!!backup,ready,confirmed};
    }catch{throw new Error("recovery-unavailable")}
  }
  async function activate(c:MatrixClient, bytes:Uint8Array<ArrayBuffer>, generated?:GeneratedSecretStorageKey) {
    await userCanEnroll(c);alive();const api=cryptoApi(c);
    const before=await remote(c);
    if(await c.secretStorage.getDefaultKeyId()!==before.id)denied();
    if(before.backup) {
      // Existing backup is never replaced. Require matching private key cached locally and valid owner signature.
      const trust=await api.isKeyBackupTrusted(before.backup);if(!trust.trusted||!trust.matchesDecryptionKey)denied();
    }
    if(before.id){
      const key=await c.secretStorage.getKey(before.id);
      if(!key||key[1].algorithm!==STORAGE||!key[1].mac||!key[1].iv||!await c.secretStorage.checkKey(bytes,key[1]))denied("recovery-exists");
    }else if(!generated){denied()}
    usable={id:before.id??undefined,bytes:bytes.slice(),enrolling:!before.id};
    alive();
    await api.bootstrapSecretStorage({
      createSecretStorageKey: async()=>{alive();if(before.id||!generated)denied();return generated!},
      setupNewKeyBackup:!before.backup,
    });
    alive();const after=await remote(c);
    if(!after.id || !after.backup?.version || before.backup && after.backup.version!==before.backup.version ||
        usable.id!==after.id || !(await status(c)).ready)denied();
    const key=await c.secretStorage.getKey(after.id!);
    if(!key||!key[1].mac||!key[1].iv||!await c.secretStorage.checkKey(bytes,key[1]))denied();
    alive();localStorage.setItem(localMarker(namespace,c),marker(after.id!,after.backup!.version!));
  }
  return {
    cryptoCallbacks,status:(c:MatrixClient)=>status(c),
    hasRestored:async(c:MatrixClient)=>(await status(c,true)).confirmed,
    /** Called before sending every SDK HTTP request: never delete an existing backup during first-time setup. */
    guard(url:URL, init?:RequestInit){
      let path:string;try{path=decodeURIComponent(url.pathname)}catch{return denied()}
      if(init?.method?.toUpperCase()==="DELETE" && /\/room_keys\/(?:version|keys)(?:\/|$)/.test(path))denied("reset-blocked");
    },
    setup:(c:MatrixClient)=>operation(async()=>{
      // No server writes before the person receives and saves this key.
      await userCanEnroll(c);const state=await remote(c);if(state.id)denied("recovery-exists");
      if(state.backup){const t=await cryptoApi(c).isKeyBackupTrusted(state.backup);if(!t.trusted||!t.matchesDecryptionKey)denied()}
      alive();if(!prepared)prepared=await cryptoApi(c).createRecoveryKeyFromPassphrase();alive();
      return prepared.encodedPrivateKey ?? denied();
    }),
    acknowledgeSaved:(c:MatrixClient)=>operation(async()=>{
      if(!prepared)denied();const k=prepared!;
      try{await activate(c,k.privateKey,k);wipePrepared()}
      catch(e){if(e instanceof Error && e.message==="recovery-exists")wipePrepared();throw e}
    }),
    restore:(c:MatrixClient,input:string)=>operation<RecoveryResult>(async()=>{
      if(typeof input!=="string" || input.length>180)denied("invalid-recovery-key");
      let bytes:Uint8Array<ArrayBuffer>;
      try{bytes=decodeRecoveryKey(input.trim())}catch{return denied("invalid-recovery-key")}
      try{
        const before=await remote(c);if(!before.id||await c.secretStorage.getDefaultKeyId()!==before.id)denied();
        const key=await c.secretStorage.getKey(before.id);
        // Official checkKey intentionally accepts metadata without a MAC; reject such legacy metadata here.
        if(!key||key[1].algorithm!==STORAGE||!key[1].mac||!key[1].iv)denied();
        if(!await c.secretStorage.checkKey(bytes,key![1]))denied("invalid-recovery-key");
        const all=await Promise.all(secrets.map(s=>c.secretStorage.isStored(s)));
        if(!before.backup || !all.every(k=>k && Object.hasOwn(k,before.id!))){
          // Recover a partial setup only from an already-authoritative device that holds the current identity.
          alive();await activate(c,bytes);return {imported:0,total:0};
        }
        alive();usable={id:before.id!,bytes:bytes.slice(),enrolling:false};
        const api=cryptoApi(c);alive();
        // Unlike a bare keys/query HTTP call, this refreshes the Rust machine's own identity.
        // On a replacement device the first sync can precede its device-list response.
        if(!await api.userHasCrossSigningKeys(c.getUserId()!,true) || !(await api.getCrossSigningStatus()).publicKeysOnDevice)denied();
        // Missing secret material must never lead to a replacement identity. No password flow for restore.
        alive();await api.bootstrapCrossSigning({authUploadDeviceSigningKeys:async()=>denied()});
        alive();await api.loadSessionBackupPrivateKeyFromSecretStorage();
        alive();const verified=await api.checkKeyBackupAndEnable();
        if(!verified || verified.backupInfo.version!==before.backup.version || !verified.trustInfo.matchesDecryptionKey || !verified.trustInfo.trusted)denied();
        alive();const out=await api.restoreKeyBackup();alive();const after=await remote(c);
        if(after.id!==before.id||after.backup?.version!==before.backup.version)denied();
        alive();localStorage.setItem(localMarker(namespace,c),marker(before.id!,before.backup.version!));
        if(out.imported>0)localStorage.setItem(localMarker(namespace,c)+"-restored",marker(before.id!,before.backup.version!));
        wipePrepared();return { imported:out.imported, total:out.total };
      }finally{bytes.fill(0)}
    }),
    // In-place SDK reset keeps local room keys. Only the server-authorised *new account generation* can promise
    // a history boundary. Never offer an in-place replacement to legacy password sessions.
    reset:async(_client:MatrixClient,_password:string,_confirm:boolean):Promise<string>=>denied("reset-blocked"),
    close(){closed=true;usable?.bytes.fill(0);usable=undefined;wipePrepared()}
  };
}
