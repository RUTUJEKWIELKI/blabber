import {
  createClient, EventType, MatrixEventEvent, RoomEvent, RoomMemberEvent, ClientEvent, MemoryStore,
  Preset, Visibility, MatrixScheduler, type MatrixClient, type Room,
} from "matrix-js-sdk";
import { VerificationMethod } from "matrix-js-sdk/lib/types.js";
import { MemoryCryptoStore } from "matrix-js-sdk/lib/crypto/store/memory-crypto-store.js";
import { CryptoEvent } from "matrix-js-sdk/lib/crypto-api/CryptoEvent.js";
import { OnlySignedDevicesIsolationMode, EventShieldColour } from "matrix-js-sdk/lib/crypto-api/index.js";
import type { Logger } from "matrix-js-sdk/lib/logger.js";
import { VerificationFlow, type VerificationView, type VerificationAction } from "./verification";
import { ciphertextOnly, deliveryScope, type SendPermit, fail, normalizedHomeserver, peerOf, validatedPair, MEGOLM, PAIR_KEY, MXID, type Failure, type StateRecord } from "./policy";
export type { VerificationView, VerificationAction };
export interface SecureRoom { id:string; name:string; membership:"join"|"invite"; peerUserId?:string }
export interface SecureMessage { id:string; sender:string; body:string }
export interface SecureChat {
  userId:string; close():Promise<void>; rooms():SecureRoom[]; createRoom(peerUserId:string):Promise<string>;
  acceptInvite(roomId:string):Promise<void>; preflight(roomId:string):Promise<void>; sendText(roomId:string,body:string):Promise<void>;
  messages(roomId:string):Promise<SecureMessage[]>; startVerification(roomId:string,peerUserId:string):Promise<void>;
  verifyOwnDevice():Promise<void>; verificationAction(action:VerificationAction,expectedTransaction?:string):Promise<void>;
}
export interface OpenSecureChatOptions {
  homeserverUrl:string; incommonUserId:string; username:string; password:string;
  onChange?:()=>void; onVerification?:(view:VerificationView)=>void; signal?:AbortSignal;
}
const silent:Logger = { trace(){},debug(){},info(){},warn(){},error(){},getChild:()=>silent };
const errors:Failure[]=["unavailable","invalid","unverified","device-busy","network","verification","unsupported-room","signin-failed"];
const sanitized=(e:unknown,otherwise:Failure):Error => new Error(e instanceof Error && errors.includes(e.message as Failure) ? e.message : otherwise);
async function hold(name:string) {
  let release!:()=>void;
  const wait = new Promise<void>(r=>{release=r});
  await new Promise<void>((ready, reject) => {
    void navigator.locks.request(name,{ifAvailable:true},async lock=>{
      if(!lock){reject(new Error("device-busy"));return;} ready();await wait;
    }).catch(reject);
  });
  return release;
}
async function namespace(origin:string,owner:string,mxid:string) {
  const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([origin,owner,mxid])));
  return "incommon-matrix-v1-"+Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,"0")).join("");
}
function descriptor(r:Room, self:string) {
  const create=r.currentState.getStateEvents(EventType.RoomCreate,"")?.getContent() as Record<string,unknown>|undefined;
  return create?.["m.federate"] === false ? peerOf(self,create[PAIR_KEY]) : undefined;
}
function stateOf(r:Room):StateRecord[] {
  return r.currentState.getStateEvents(EventType.RoomMember).concat(
    [EventType.RoomCreate,EventType.RoomEncryption,EventType.RoomHistoryVisibility,EventType.RoomJoinRules,EventType.RoomGuestAccess,EventType.RoomTombstone].flatMap(t=>r.currentState.getStateEvents(t))
  ).map(e=>({type:e.getType(),state_key:e.getStateKey(),content:e.getContent()}));
}
function freshSync(c:MatrixClient) {
  const s=c.getSyncState();if(s!=="PREPARED"&&s!=="SYNCING")fail("network");
}
async function initialSync(c:MatrixClient) {
  if(c.getSyncState()==="PREPARED"||c.getSyncState()==="SYNCING")return;
  await new Promise<void>((resolve,reject)=>{
    const done=()=>{clearTimeout(timer);c.off(ClientEvent.Sync,changed)};
    const changed=()=>{const state=c.getSyncState();if(state==="PREPARED"||state==="SYNCING"){done();resolve()}else if(state==="ERROR"||state==="STOPPED"){done();reject(new Error("network"))}};
    const timer=setTimeout(()=>{done();reject(new Error("network"))},30000);c.on(ClientEvent.Sync,changed);changed();
  });
}
/** A separate private Matrix account is intentional. No Incommon cookie/session is sent to Matrix. */
export async function openSecureChat(options:OpenSecureChatOptions):Promise<SecureChat> {
  const {username:self,incommonUserId,signal,onChange,onVerification}=options;
  let password=options.password;
  const origin=normalizedHomeserver(options.homeserverUrl);
  if(!MXID.test(self) || self.length>255 || !incommonUserId || !password)fail("invalid");
  if(!globalThis.isSecureContext || !globalThis.indexedDB || !navigator.locks || !crypto.subtle || signal?.aborted)fail("unavailable");
  const ns=await namespace(origin,incommonUserId,self);
  const release=await hold(ns);
  let client:MatrixClient|undefined,closed=false, sending=false, permit:SendPermit|undefined;
  const life=new AbortController();
  const flow=new VerificationFlow(v=>{if(!closed)onVerification?.(v)});
  const change=()=>{if(!closed)onChange?.()};
  const close=async()=>{
    if(closed)return;
    closed=true;life.abort();signal?.removeEventListener("abort",onAbort);window.removeEventListener("pagehide",onAbort);
    try {flow.clear();client?.stopClient();client?.removeAllListeners();client?.http.abort();client?.setAccessToken("");}
    finally {release();}
  };
  const onAbort=()=>{void close()};
  signal?.addEventListener("abort",onAbort,{once:true});window.addEventListener("pagehide",onAbort,{once:true});
  // Login access tokens and decrypted messages live only in this page. Cookies, redirects and third-party fetches are disabled.
  const fixedFetch:typeof fetch=async(input,init)=>{
    if(closed)fail("unavailable");
    const u=new URL(input instanceof Request ? input.url : input.toString(),origin);
    if(u.origin!==origin || !u.pathname.startsWith("/_matrix/") || u.username || u.password)fail("invalid");
    ciphertextOnly(u,init);deliveryScope(u,init,self,permit);
    if(permit && init?.method?.toUpperCase()==="PUT" && /\/(?:send|sendToDevice)\//.test(u.pathname)){
      const r=client?.getRoom(permit.roomId);if(!r)fail("unsupported-room");validatedPair(stateOf(r),self,permit.peer);
    }
    const signals=[life.signal,...(init?.signal?[init.signal]:[])];
    return fetch(u,{...init,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store",signal:AbortSignal.any(signals)});
  };
  try {
    if(signal?.aborted)fail("unavailable");
    const pointer=ns+"-device";
    let device=localStorage.getItem(pointer);
    if(!device){device="INC_"+crypto.randomUUID();localStorage.setItem(pointer,device);}
    if(!/^INC_[0-9a-f-]{36}$/.test(device))fail("unavailable");
    const res=await fixedFetch(origin+"/_matrix/client/v3/login",{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({type:"m.login.password",identifier:{type:"m.id.user",user:self},password,device_id:device,initial_device_display_name:"incommon"}),
    });
    if(!res.ok)fail("signin-failed");
    const auth=await res.json() as {user_id?:string;device_id?:string;access_token?:string};
    if(auth.user_id!==self||auth.device_id!==device||!auth.access_token)fail("signin-failed");
    const c=client=createClient({baseUrl:origin,userId:self,deviceId:device,accessToken:auth.access_token,
      fetchFn:fixedFetch,logger:silent,store:new MemoryStore(),cryptoStore:new MemoryCryptoStore(),scheduler:new MatrixScheduler(()=>-1),disableVoip:true,verificationMethods:[VerificationMethod.Sas]});
    await c.initRustCrypto({useIndexedDB:true,cryptoDatabasePrefix:ns+"-"+device});
    const cryptoApi=c.getCrypto();if(!cryptoApi)fail("unavailable");
    const api=cryptoApi;
    api.setDeviceIsolationMode(new OnlySignedDevicesIsolationMode());
    // Don't retain the credentials supplied by the form for callbacks after initialization.
    const {ed25519}=await api.getOwnDeviceKeys();
    const previous=localStorage.getItem(pointer+"-identity");
    if(previous&&previous!==ed25519)fail("unverified");
    localStorage.setItem(pointer+"-identity",ed25519);
    c.on(RoomEvent.Timeline,change);c.on(RoomMemberEvent.Membership,change);c.on(ClientEvent.Room,change);
    c.on(MatrixEventEvent.Decrypted,change);c.on(ClientEvent.Sync,change);
    // Peer verification is to-device (the SDK's in-room helper sends a plaintext verification prompt).
    c.on(CryptoEvent.VerificationRequestReceived,r=>{
      const known=r.otherUserId===self || c.getRooms().some(room=>room.getMyMembership()==="join" && descriptor(room,self)===r.otherUserId);
      if(!r.roomId && known)flow.track(r);
    });
    await c.startClient({initialSyncLimit:30,lazyLoadMembers:false});await initialSync(c);
    // Bootstrap an identity only if the server says there isn't one. Never silently reset or replace an existing identity.
    const remote=await c.downloadKeysForUsers([self]);
    if(Object.keys(remote.failures??{}).length)fail("network");
    if(!remote.master_keys?.[self] && Object.keys(remote.device_keys[self]??{}).every(d=>d===device)) {
      await api.bootstrapCrossSigning({authUploadDeviceSigningKeys:async send=>{
        try {await send(null);}catch(e){const err=e as {httpStatus?:number;data?:{session?:string;flows?:{stages?:string[]}[]}};
          if(err.httpStatus!==401 || !err.data?.session || !err.data.flows?.some(f=>f.stages?.includes("m.login.password")))throw e;
          await send({type:"m.login.password",identifier:{type:"m.id.user",user:self},password,session:err.data.session});
        }
      }});
    }
    password="";
    const active=()=>{if(closed)fail("unavailable");freshSync(c)};
    const roomFor=(id:string)=>{active();const r=c.getRoom(id);if(!r || r.getMyMembership()!=="join" || !descriptor(r,self))fail("unsupported-room");return r};
    async function checkRoom(id:string) {
      const room=roomFor(id);
      const peer=validatedPair(stateOf(room),self);
      if(!await api.isEncryptionEnabledInRoom(id))fail("unsupported-room");
      validatedPair(await c.roomState(id),self,peer);active();
      if(validatedPair(stateOf(room),self)!==peer)fail("unsupported-room");
      return peer;
    }
    async function trusted(id:string) {
      const peer=await checkRoom(id), ids=[self,peer];
      const allowed=new Map<string,Set<string>>();
      const [live,cached]=await Promise.all([c.downloadKeysForUsers(ids),api.getUserDeviceInfo(ids,true)]);
      if(Object.keys(live.failures??{}).length)fail("network");
      for(const uid of ids){
        const owner=await api.getUserVerificationStatus(uid);
        if(!owner.isCrossSigningVerified()||owner.needsUserApproval||!live.master_keys?.[uid])fail("unverified");
        const listed=Object.entries(live.device_keys[uid]??{}), known=cached.get(uid);
        if(!listed.length || !known || known.size!==listed.length || (uid===self && !known.has(device!)))fail("unverified");
        allowed.set(uid,new Set(listed.map(([did])=>did)));
        for(const [did,entry] of listed) {
          const status=await api.getDeviceVerificationStatus(uid,did), local=known.get(did);
          if(!status?.signedByOwner||!status.crossSigningVerified||status.blocked || !local?.getFingerprint() || !local.getIdentityKey() ||
              entry.keys["ed25519:"+did]!==local.getFingerprint() || entry.keys["curve25519:"+did]!==local.getIdentityKey())fail("unverified");
        }
      }
      active();validatedPair(stateOf(roomFor(id)),self,peer);return {roomId:id,peer,allowed};
    }
    const operation=<T,A extends unknown[]>(fn:(...args:A)=>Promise<T>,fallback:Failure="network")=>async(...args:A)=>{
      try{active();return await fn(...args);}catch(e){throw sanitized(e,fallback);}
    };
    return {
      userId:self,close,
      rooms:()=>closed?[]:c.getRooms().flatMap(r=>{
        const membership=r.getMyMembership(),peer=descriptor(r,self);
        if(!peer || (membership!=="join"&&membership!=="invite"))return [];
        return [{id:r.roomId,name:peer,peerUserId:peer,membership}];
      }),
      createRoom:operation(async(peer:string)=>{
        if(!peerOf(self,[self,peer]))fail("invalid");
        const r=await c.createRoom({visibility:Visibility.Private,preset:Preset.PrivateChat,is_direct:true,invite:[peer],
          creation_content:{"m.federate":false,[PAIR_KEY]:[self,peer]},
          power_level_content_override:{invite:100,kick:100,ban:100,users_default:0,state_default:100},
          initial_state:[{type:EventType.RoomEncryption,state_key:"",content:{algorithm:MEGOLM}},
            {type:EventType.RoomHistoryVisibility,state_key:"",content:{history_visibility:"joined"}},
            {type:EventType.RoomGuestAccess,state_key:"",content:{guest_access:"forbidden"}}]});
        return r.room_id;
      }),
      acceptInvite:operation(async(id:string)=>{const r=c.getRoom(id);if(r?.getMyMembership()!=="invite"||!descriptor(r,self))fail("unsupported-room");await c.joinRoom(id);}),
      preflight:operation(async(id:string)=>{await trusted(id);}),
      sendText:operation(async(id:string,body:string)=>{
        if(!body.trim() || body.length>4000)fail("invalid");
        if(sending)fail("device-busy");sending=true;
        try{permit=await trusted(id);await c.sendTextMessage(id,body);}
        finally{permit=undefined;sending=false;}
      }),
      messages:operation(async(id:string)=>{
        const room=roomFor(id),who=validatedPair(stateOf(room),self);
        const result:SecureMessage[]=[];
        for(const e of room.getLiveTimeline().getEvents().slice(-100)) {
          if(e.getWireType()!==EventType.RoomMessageEncrypted || e.getWireContent().algorithm!==MEGOLM || e.getRoomId()!==id || ![self,who].includes(e.getSender()??""))continue;
          await c.decryptEventIfNeeded(e);
          const sender=e.getSender(),eventId=e.getId(),content=e.getClearContent();
          if(!sender||!eventId||e.isDecryptionFailure()||e.getType()!==EventType.RoomMessage||content?.msgtype!=="m.text"||typeof content.body!=="string")continue;
          if(!(await api.getUserVerificationStatus(sender)).isCrossSigningVerified() || (await api.getEncryptionInfoForEvent(e))?.shieldColour!==EventShieldColour.NONE)continue;
          result.push({id:eventId,sender,body:content.body});
        }
        active();return result;
      }),
      startVerification:operation(async(id:string,peer:string)=>{
        if(flow.busy||await checkRoom(id)!==peer)fail("verification");
        const devices=(await api.getUserDeviceInfo([peer],true)).get(peer);
        if(!devices?.size)fail("unverified");
        for(const did of [...devices.keys()].sort()){
          const s=await api.getDeviceVerificationStatus(peer,did);
          if(s?.signedByOwner && !s.blocked){flow.track(await api.requestDeviceVerification(peer,did));return;}
        }
        fail("unverified");
      },"verification"),
      verifyOwnDevice:operation(async()=>{if(flow.busy)fail("verification");flow.track(await api.requestOwnUserVerification());},"verification"),
      verificationAction:operation((action:VerificationAction,expected?:string)=>flow.act(action,expected),"verification")
    };
  } catch(e) {password="";await close();throw sanitized(e,"network");}
}
