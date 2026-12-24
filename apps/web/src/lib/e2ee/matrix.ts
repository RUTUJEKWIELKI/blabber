import {
  createClient, EventType, MatrixEventEvent, RoomEvent, RoomMemberEvent, ClientEvent, MemoryStore,
  MatrixScheduler, type MatrixClient, type Room,
} from "matrix-js-sdk";
import { VerificationMethod } from "matrix-js-sdk/lib/types.js";
import { MemoryCryptoStore } from "matrix-js-sdk/lib/crypto/store/memory-crypto-store.js";
import { CryptoEvent } from "matrix-js-sdk/lib/crypto-api/CryptoEvent.js";
import { OnlySignedDevicesIsolationMode, EventShieldColour, EventShieldReason } from "matrix-js-sdk/lib/crypto-api/index.js";
import type { Logger } from "matrix-js-sdk/lib/logger.js";
import { VerificationFlow, type VerificationView, type VerificationAction } from "./verification";
import { ciphertextOnly, deliveryScope, type SendPermit, fail, normalizedHomeserver, peerOf, validatedScopedRoster, scopedRoster, sameRoomScope, type RoomScope, makeGroupRoom, sealedGroupPowers, validDevicePermit, MEGOLM, MXID, type Failure, type StateRecord } from "./policy";
import {makeRecovery} from "./recovery";
import {connectBound,checkBound,checkBoundPeers,resetBound,resolveBoundPeer,type BoundSession} from "./bound-session";
import {uploadEncryptedAttachment,readEncryptedAttachment,downloadEncryptedAttachment} from "./attachments";
import { activateBoundConversation, restartBoundConversation, boundConversationStatus, mappedRoomFromStatus, type SecureConversationStatus } from "./conversation-status";
export type { VerificationView, VerificationAction };
export interface SecureRoom { id:string; name:string; membership:"join"|"invite"; peerUserId?:string; peerUserIds:string[] }
export interface SecureMessage { id:string; sender:string; body:string; recovered?:true; attachment?:{name:string;size:number;mime:string} }
export interface SecureChat {
  userId:string; close():Promise<void>; rooms():SecureRoom[]; createRoom(peerUserId:string):Promise<string>;
  acceptInvite(roomId:string):Promise<void>; preflight(roomId:string):Promise<void>; sendText(roomId:string,body:string):Promise<void>;
  messages(roomId:string,includeRecovered?:boolean):Promise<SecureMessage[]>; startVerification(roomId:string,peerUserId:string):Promise<void>;
  verifyOwnDevice():Promise<void>; verificationAction(action:VerificationAction,expectedTransaction?:string):Promise<void>;
  recoveryStatus():Promise<{hasKey:boolean;hasBackup:boolean;ready:boolean;confirmed:boolean}>;
  setupRecovery():Promise<string>; acknowledgeRecoverySaved():Promise<void>; restoreRecovery(key:string):Promise<{imported:number,total:number}>;
  resetAccount?(confirmed:boolean):Promise<void>; lookupPeer?(username:string):Promise<string>;
  refreshMappedConversation?():Promise<SecureConversationStatus>;
  mappedConversationStatus?():SecureConversationStatus|null;
  activateMappedConversation?(epoch:number):Promise<void>;
  restartMappedConversation?(epoch:number,confirmed:boolean):Promise<void>;
  createGroup(peerIds:string[]):Promise<string>; sendAttachment(roomId:string,file:File):Promise<void>; downloadAttachment(roomId:string,eventId:string):Promise<Blob>;
}
export type OpenSecureChatOptions = {homeserverUrl:string; incommonUserId:string;
  onChange?:()=>void; onVerification?:(view:VerificationView)=>void; onClosed?:()=>void; signal?:AbortSignal;
} & ({bound:true; newDevice?:boolean; mappedConversationId?:string; username?:never; password?:never}|{bound?:false;username:string;password:string;mappedConversationId?:never});
const silent:Logger = { trace(){},debug(){},info(){},warn(){},error(){},getChild:()=>silent };
const errors:string[]=["unavailable","invalid","unverified","device-busy","network","verification","unsupported-room","signin-failed","device-binding-invalid","step_up_required","recovery-exists","recovery-unavailable","invalid-recovery-key","reset-blocked"];
const sanitized=(e:unknown,otherwise:Failure):Error => new Error(e instanceof Error && errors.includes(e.message) ? e.message : otherwise);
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
function descriptor(r:Room, self:string, scope:RoomScope) {
  const create=r.currentState.getStateEvents(EventType.RoomCreate,"")?.getContent() as Record<string,unknown>|undefined;
  return scopedRoster(self,r.roomId,create,scope);
}
function stateOf(r:Room):StateRecord[] {
  return r.currentState.getStateEvents(EventType.RoomMember).concat(
    [EventType.RoomCreate,EventType.RoomEncryption,EventType.RoomHistoryVisibility,EventType.RoomJoinRules,EventType.RoomGuestAccess,EventType.RoomTombstone,EventType.RoomPowerLevels,"m.room.third_party_invite"].flatMap(t=>r.currentState.getStateEvents(t))
  ).map(e=>({type:e.getType(),state_key:e.getStateKey(),content:e.getContent()}));
}
function freshSync(c:MatrixClient) {
  const s=c.getSyncState();if(s!=="PREPARED"&&s!=="SYNCING")fail("network");
}
async function initialSync(c:MatrixClient, signal:AbortSignal) {
  if(signal.aborted)fail("unavailable");
  if(c.getSyncState()==="PREPARED"||c.getSyncState()==="SYNCING")return;
  await new Promise<void>((resolve,reject)=>{
    const done=()=>{clearTimeout(timer);c.off(ClientEvent.Sync,changed);signal.removeEventListener("abort",cancel)};
    const cancel=()=>{done();reject(new Error("unavailable"))};
    const changed=()=>{const state=c.getSyncState();if(state==="PREPARED"||state==="SYNCING"){done();resolve()}else if(state==="ERROR"||state==="STOPPED"){done();reject(new Error("network"))}};
    const timer=setTimeout(()=>{done();reject(new Error("network"))},30000);c.on(ClientEvent.Sync,changed);signal.addEventListener("abort",cancel,{once:true});if(signal.aborted)cancel();else changed();
  });
}
/** A separate private Matrix account is intentional. No Incommon cookie/session is sent to Matrix. */
export async function openSecureChat(options:OpenSecureChatOptions):Promise<SecureChat> {
  const {incommonUserId,signal,onChange,onVerification,onClosed}=options;
  let self=options.username??"", password=options.password??"";
  const origin=normalizedHomeserver(options.homeserverUrl);
  const mappedId=options.mappedConversationId;
  if(mappedId!==undefined && (!options.bound || !/^[A-Za-z0-9_-]{1,255}$/.test(mappedId)))fail("invalid");
  if(!incommonUserId || (!options.bound && (!MXID.test(self) || self.length>255 || !password)))fail("invalid");
  if(!globalThis.isSecureContext || !globalThis.indexedDB || !navigator.locks || !crypto.subtle || signal?.aborted)fail("unavailable");
  const accountNs=await namespace(origin,incommonUserId,options.bound?"managed":self);
  const release=await hold(accountNs);
  let client:MatrixClient|undefined,closed=false,opened=false,sending=false,permit:SendPermit|undefined;
  let initializing=true,cleaned=false;
  let ns=accountNs, bound:BoundSession|undefined, recovery:ReturnType<typeof makeRecovery>|undefined;
  let attachmentUpload=false, leaseTimer:ReturnType<typeof setInterval>|undefined, leaseUntil=0, leaseCheck:Promise<void>|undefined;
  let mappedTimer:ReturnType<typeof setInterval>|undefined, mappedPending:Promise<SecureConversationStatus>|undefined;
  let scope:RoomScope=mappedId===undefined?undefined:null;
  let mappedStatus:SecureConversationStatus|undefined;
  const life=new AbortController();
  let changeTimer:ReturnType<typeof setTimeout>|undefined;
  const change=()=>{if(!closed && !changeTimer)changeTimer=setTimeout(()=>{changeTimer=undefined;if(!closed)onChange?.();},100);};
  const flow=new VerificationFlow(v=>{if(!closed){onVerification?.(v);if(v.phase==="done"||v.phase==="cancelled")change();}});
  // Initialization may open an IndexedDB-backed Rust store asynchronously.
  // Abort network and callbacks immediately, but hold the single-writer lock
  // until initialization settles and the actual SDK instance is stopped.
  const finishClose=()=>{
    if(cleaned || initializing)return;
    cleaned=true;
    try {
      client?.stopClient();
    } finally {
      try { client?.removeAllListeners(); client?.http.abort(); client?.setAccessToken(""); }
      finally { if(bound)bound.accessToken=""; release(); if(opened)onClosed?.(); }
    }
  };
  const close=async()=>{
    try { if(!closed){
      closed=true;life.abort();clearInterval(leaseTimer);clearInterval(mappedTimer);clearTimeout(changeTimer);
      signal?.removeEventListener("abort",onAbort);window.removeEventListener("pagehide",onAbort);
      password="";flow.clear();recovery?.close();client?.http.abort();client?.setAccessToken("");if(bound)bound.accessToken="";
    } } finally { finishClose(); }
  };
  const ensureOpening=()=>{if(closed||signal?.aborted)fail("unavailable");};
  const onAbort=()=>{void close()};
  signal?.addEventListener("abort",onAbort,{once:true});window.addEventListener("pagehide",onAbort,{once:true});
  const ensureLease=async(force=false)=>{
    if(!bound)return;
    if(closed)fail("unavailable");
    if(!force && Date.now()<leaseUntil)return;
    if(!leaseCheck)leaseCheck=checkBound(bound.deviceBinding,life.signal).then(()=>{leaseUntil=Date.now()+30_000;}).catch(async()=>{await close();fail("signin-failed");}).finally(()=>{leaseCheck=undefined;});
    await leaseCheck;
  };
  const scopeChanged=(next:RoomScope)=>{
    if(!sameRoomScope(scope,next)){scope=next;flow.clear();change();}
  };
  function mappedContext(){
    if(!mappedId||!bound||closed)return fail("unsupported-room");
    return {conversationId:mappedId,expectedOwnerId:incommonUserId,deviceBinding:bound.deviceBinding};
  }
  function applyMappedStatus(status:SecureConversationStatus){
    ensureOpening();
    const next=mappedRoomFromStatus(status,self);
    scopeChanged(next);
    if(JSON.stringify(mappedStatus)!==JSON.stringify(status)){mappedStatus=status;change();}
    return status;
  }
  async function refreshMapped(fresh=false):Promise<SecureConversationStatus>{
    if(!mappedId)return fail("unsupported-room");
    // Serialize mapping observations. A send or read must not rely on a status
    // poll that began before the action; neither can an older out-of-order
    // response resurrect an inactive generation after a newer observation.
    if(fresh)while(mappedPending)await mappedPending.catch(()=>undefined);
    ensureOpening();
    if(!mappedPending) mappedPending=boundConversationStatus(mappedContext(),life.signal).then(applyMappedStatus)
      .catch(e=>{
        if(!closed){
          const hadStatus=mappedStatus!==undefined;
          scopeChanged(null);mappedStatus=undefined;
          if(hadStatus)change();
        }
        throw e;
      }).finally(()=>{mappedPending=undefined;});
    return mappedPending;
  }
  async function currentScope(id:string,expected?:RoomScope){
    if(mappedId){await refreshMapped(true);ensureOpening();if(!scope || scope.roomId!==id || (expected!==undefined&&!sameRoomScope(scope,expected)))fail("unsupported-room");}
    return scope;
  }
  // Matrix token and plaintext remain in this page; no cookies, redirects or third-party fetches.
  const fixedFetch:typeof fetch=async(input,init)=>{
    if(closed)fail("unavailable");
    const u=new URL(input instanceof Request ? input.url : input.toString(),origin);
    if(u.origin!==origin || !u.pathname.startsWith("/_matrix/") || u.username || u.password)fail("invalid");
    ciphertextOnly(u,init);deliveryScope(u,init,self,permit);recovery?.guard(u,init);
    if(u.pathname==="/_matrix/media/v3/upload" && (!attachmentUpload || init?.method!=="POST" || u.search || new Headers(init.headers).get("Content-Type")!=="application/octet-stream" || !(init.body instanceof Uint8Array)))fail("invalid");
    if(permit && init?.method?.toUpperCase()==="PUT" && /\/(?:send|sendToDevice)\//.test(u.pathname)){
      const inFlight=permit;
      const before=scope;
      const authorized=await currentScope(inFlight.roomId,before);
      if(closed||permit!==inFlight)fail("unavailable");
      const r=client?.getRoom(inFlight.roomId);if(!r)fail("unsupported-room");
      validatedScopedRoster(stateOf(r),self,inFlight.roomId,authorized,inFlight.roster);
    }
    const signals=[life.signal,...(init?.signal?[init.signal]:[])];
    return fetch(u,{...init,credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store",signal:AbortSignal.any(signals)});
  };
  try {
    ensureOpening();
    const bindingKey=accountNs+"-binding";
    if(options.bound){
      bound=await connectBound(incommonUserId,origin,options.newDevice?null:localStorage.getItem(bindingKey),life.signal);
      ensureOpening();
      self=bound.userId; ns=await namespace(origin,incommonUserId,self);
      ensureOpening();
      localStorage.setItem(bindingKey,bound.deviceBinding);
      leaseUntil=Date.now()+30_000;
      leaseTimer=setInterval(()=>{void ensureLease(true).catch(()=>undefined)},45_000);
    }
    recovery=makeRecovery(ns);
    const rc=recovery;
    const pointer=ns+"-device";
    let device=bound?.deviceId??localStorage.getItem(pointer);
    if(!device){device="INC_"+crypto.randomUUID();}
    if(!/^INC_[0-9a-f-]{36}$/.test(device))fail("unavailable");
    const existingDevice=localStorage.getItem(pointer);
    const fingerprintKey=pointer+"-identity-"+device;
    const legacyFingerprint=existingDevice===device?localStorage.getItem(pointer+"-identity"):null;
    if(!bound && existingDevice && existingDevice!==device)fail("unverified");
    let accessToken=bound?.accessToken;
    if(!accessToken){
      const res=await fixedFetch(origin+"/_matrix/client/v3/login",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({type:"m.login.password",identifier:{type:"m.id.user",user:self},password,device_id:device,initial_device_display_name:"incommon"}),
      });
      if(!res.ok)fail("signin-failed");
      const auth=await res.json() as {user_id?:string;device_id?:string;access_token?:string};
      ensureOpening();
      if(auth.user_id!==self||auth.device_id!==device||!auth.access_token)fail("signin-failed"); accessToken=auth.access_token;
    }
    const c=client=createClient({baseUrl:origin,userId:self,deviceId:device,accessToken,
      fetchFn:fixedFetch,logger:silent,store:new MemoryStore(),cryptoStore:new MemoryCryptoStore(),scheduler:new MatrixScheduler(()=>-1),disableVoip:true,verificationMethods:[VerificationMethod.Sas],cryptoCallbacks:rc.cryptoCallbacks});
    await c.initRustCrypto({useIndexedDB:true,cryptoDatabasePrefix:ns+"-"+device});
    ensureOpening();
    const cryptoApi=c.getCrypto();if(!cryptoApi)fail("unavailable");
    const api=cryptoApi;
    api.setDeviceIsolationMode(new OnlySignedDevicesIsolationMode());
    // Don't retain the credentials supplied by the form for callbacks after initialization.
    const {ed25519}=await api.getOwnDeviceKeys();
    ensureOpening();
    const previous=localStorage.getItem(fingerprintKey)??legacyFingerprint;
    if(previous&&previous!==ed25519)fail("unverified");
    localStorage.setItem(pointer,device);localStorage.setItem(fingerprintKey,ed25519);
    c.on(RoomEvent.Timeline,change);c.on(RoomMemberEvent.Membership,change);c.on(ClientEvent.Room,change);
    c.on(CryptoEvent.UserTrustStatusChanged,change);
    c.on(MatrixEventEvent.Decrypted,change);c.on(ClientEvent.Sync,(state,_previous,data)=>{
      const err=data?.error as {errcode?:string;httpStatus?:number}|undefined;
      if(bound && (err?.errcode==="M_UNKNOWN_TOKEN" || err?.httpStatus===401)){void close();return;}
      if(state!=="STOPPED" && state!==_previous)change();
    });
    // Peer verification is to-device (the SDK's in-room helper sends a plaintext verification prompt).
    c.on(CryptoEvent.VerificationRequestReceived,r=>{
      const known=r.otherUserId===self || c.getRooms().some(room=>room.getMyMembership()==="join" && descriptor(room,self,scope)?.includes(r.otherUserId));
      if(!r.roomId && known)flow.track(r);
    });
    await c.startClient({initialSyncLimit:30,lazyLoadMembers:false});
    ensureOpening();await initialSync(c,life.signal);ensureOpening();
    // Bootstrap an identity only if the server says there isn't one. Never silently reset or replace an existing identity.
    const remote=await c.downloadKeysForUsers([self]);
    ensureOpening();
    if(Object.keys(remote.failures??{}).length)fail("network");
    if(!remote.master_keys?.[self] && Object.keys(remote.device_keys[self]??{}).every(d=>d===device)) {
      await api.bootstrapCrossSigning({authUploadDeviceSigningKeys:async send=>{
        try {await send(null);}catch(e){const err=e as {httpStatus?:number;data?:{session?:string;flows?:{stages?:string[]}[]}};
          if(options.bound || err.httpStatus!==401 || !err.data?.session || !err.data.flows?.some(f=>f.stages?.includes("m.login.password")))throw e;
          await send({type:"m.login.password",identifier:{type:"m.id.user",user:self},password,session:err.data.session});
        }
      }});
    }
    ensureOpening();password="";
    const active=()=>{if(closed)fail("unavailable");freshSync(c)};
    const roomFor=(id:string)=>{active();const r=c.getRoom(id);if(!r || r.getMyMembership()!=="join" || !descriptor(r,self,scope))fail("unsupported-room");return r};
    async function checkRoom(id:string) {
      const authorized=await currentScope(id,scope);
      const room=roomFor(id);
      const roster=validatedScopedRoster(stateOf(room),self,id,authorized);
      if(!await api.isEncryptionEnabledInRoom(id))fail("unsupported-room");
      validatedScopedRoster(await c.roomState(id),self,id,authorized,roster);active();
      if(!sameRoomScope(scope,authorized))fail("unsupported-room");
      validatedScopedRoster(stateOf(room),self,id,authorized,roster);
      return roster;
    }
    let recoveryReadUntil=0;
    async function requireRecovery(fresh=false){
      if(!fresh && Date.now()<recoveryReadUntil)return;
      const state=await rc.status(c);if(!state.ready||!state.confirmed)throw new Error("recovery-unavailable");
      recoveryReadUntil=Date.now()+2_000;
    }
    async function eligible(peers:readonly string[],group:boolean){if(bound&&!mappedId)await checkBoundPeers(peers,group,life.signal);}
    async function trusted(id:string) {
      await requireRecovery(true);
      const ids=await checkRoom(id);
      await eligible(ids.filter(uid=>uid!==self),ids.length>2);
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
      const authorized=await currentScope(id,scope);
      active();validatedScopedRoster(stateOf(roomFor(id)),self,id,authorized,ids);
      return validDevicePermit(id,self,ids,allowed);
    }
    // Coalesce UI-only status checks. Writes never use this cache and refresh room/device/peer policy independently.
    const previews=new Map<string,{until:number;pending:Promise<void>}>();
    function previewTrust(id:string){
      const existing=previews.get(id);if(existing && Date.now()<existing.until)return existing.pending;
      if(previews.size>=20)previews.delete(previews.keys().next().value!);
      const entry={until:Date.now()+3_000,pending:trusted(id).then(()=>undefined)};
      previews.set(id,entry);return entry.pending;
    }
    const operation=<T,A extends unknown[]>(fn:(...args:A)=>Promise<T>,fallback:Failure="network")=>async(...args:A)=>{
      try{active();await ensureLease();return await fn(...args);}catch(e){throw sanitized(e,fallback);}
    };
    if(mappedId){
      // A pending/unavailable generation can still enroll and recover the user's
      // device. No mapped room is exposed until an authoritative result arrives.
      await refreshMapped().catch(()=>undefined);
      ensureOpening();
      mappedTimer=setInterval(()=>{void refreshMapped().catch(()=>undefined)},5000);
    }
    ensureOpening();initializing=false;opened=true;
    return {
      userId:self,close,
      rooms:()=>closed?[]:c.getRooms().flatMap(r=>{
        const membership=r.getMyMembership(),roster=descriptor(r,self,scope);
        if(!roster || (membership!=="join"&&membership!=="invite"))return [];
        const peers=roster.filter(id=>id!==self);
        return [{id:r.roomId,name:peers.join(", "),peerUserId:peers.length===1?peers[0]:undefined,peerUserIds:peers,membership}];
      }),
      recoveryStatus:operation(()=>rc.status(c)), setupRecovery:operation(()=>rc.setup(c)),
      acknowledgeRecoverySaved:operation(async()=>{await rc.acknowledgeSaved(c);change();}),
      restoreRecovery:operation(async(key:string)=>{const restored=await rc.restore(c,key);change();return restored;}),
      ...(mappedId?{
        refreshMappedConversation:operation(()=>refreshMapped()),
        mappedConversationStatus:()=>closed||!mappedStatus?null:{
          ...mappedStatus,...(mappedStatus.mxids?{mxids:[...mappedStatus.mxids]}:{})
        },
        activateMappedConversation:operation(async(epoch:number)=>{
          await requireRecovery(true);
          const fresh=await refreshMapped(true);
          if(fresh.state!=="pending" || fresh.epoch!==epoch || !fresh.consented ||
              fresh.memberCount<2 || fresh.consentCount!==fresh.memberCount)fail("unsupported-room");
          // Server allocates the exact sealed room. Do not send a proposed room or roster.
          scopeChanged(null);
          await activateBoundConversation({...mappedContext(),epoch},life.signal);
          // Use serialized, authoritative status after activation; do not make
          // an activation response visible as a room while a status read exists.
          await refreshMapped(true);
          change();
        }),
        restartMappedConversation:operation(async(epoch:number,confirmed:boolean)=>{
          if(confirmed!==true)fail("unsupported-room");
          await requireRecovery(true);
          const fresh=await refreshMapped(true);
          if(fresh.state!=="paused" || fresh.epoch!==epoch)fail("unsupported-room");
          scopeChanged(null);
          await restartBoundConversation({...mappedContext(),epoch},life.signal);
          await refreshMapped(true);
          change();
        })
      }:{}),
      ...(bound?{...(mappedId?{}:{lookupPeer:operation((username:string)=>resolveBoundPeer(username,life.signal))}),resetAccount:operation(async(confirmed:boolean)=>{
        if(!confirmed)throw new Error("reset-blocked");
        // Rotation replaces the account generation, never resets or exports old device keys.
        const next=await resetBound(self,origin,life.signal);
        if(next.userId===self)throw new Error("reset-blocked");
        localStorage.setItem(bindingKey,next.deviceBinding);next.accessToken="";
        await close();
      })}:{}),
      createRoom:operation(async(peer:string)=>{
        if(mappedId)fail("unsupported-room");
        await requireRecovery();
        if(!peerOf(self,[self,peer]))fail("invalid");
        await eligible([peer],false);
        const r=await c.createRoom(makeGroupRoom(self,[peer]));
        await c.sendStateEvent(r.room_id,EventType.RoomPowerLevels,sealedGroupPowers(),"");
        return r.room_id;
      }),
      createGroup:operation(async(peers:string[])=>{
        if(mappedId)fail("unsupported-room");
        await requireRecovery();
        const opts=makeGroupRoom(self,peers);await eligible(peers,peers.length>1);
        const r=await c.createRoom(opts);
        await c.sendStateEvent(r.room_id,EventType.RoomPowerLevels,sealedGroupPowers(),"");
        return r.room_id;
      }),
      acceptInvite:operation(async(id:string)=>{
        await requireRecovery(true);const authorized=await currentScope(id,scope);
        const r=c.getRoom(id);const roster=r&&descriptor(r,self,authorized);
        if(r?.getMyMembership()!=="invite"||!roster)fail("unsupported-room");
        await eligible(roster.filter(uid=>uid!==self),roster.length>2);
        if(!sameRoomScope(scope,authorized))fail("unsupported-room");
        await c.joinRoom(id);
      }),
      preflight:operation((id:string)=>previewTrust(id)),
      sendText:operation(async(id:string,body:string)=>{
        if(!body.trim() || body.length>4000)fail("invalid");
        if(sending)fail("device-busy");sending=true;
        try{permit=await trusted(id);await c.sendTextMessage(id,body);}
        finally{permit=undefined;sending=false;}
      }),
      sendAttachment:operation(async(id:string,file:File)=>{
        if(sending)fail("device-busy");sending=true;
        try{
          permit=await trusted(id);
          attachmentUpload=true;
          const content=await uploadEncryptedAttachment(file,{origin,serverName:self.slice(self.indexOf(":")+1),accessToken:c.getAccessToken()??"",signal:life.signal,fetchFn:fixedFetch});
          attachmentUpload=false;
          permit=await trusted(id); await c.sendMessage(id,content);
        }finally{attachmentUpload=false;permit=undefined;sending=false;}
      }),
      downloadAttachment:operation(async(id:string,eventId:string)=>{
        await requireRecovery(); const room=roomFor(id),roster=await checkRoom(id);
        const event=room.getLiveTimeline().getEvents().find(e=>e.getId()===eventId);
        if(!event||!roster.includes(event.getSender()??"")||event.getWireType()!==EventType.RoomMessageEncrypted||event.getWireContent().algorithm!==MEGOLM||event.getRoomId()!==id)fail("invalid");
        await c.decryptEventIfNeeded(event);
        const sender=event.getSender();if(!sender||event.isDecryptionFailure()||event.getType()!==EventType.RoomMessage)fail("unverified");
        const senderTrust=await api.getUserVerificationStatus(sender);
        if(!senderTrust.isCrossSigningVerified()||senderTrust.needsUserApproval||(await api.getEncryptionInfoForEvent(event))?.shieldColour!==EventShieldColour.NONE)fail("unverified");
        const attachment=readEncryptedAttachment(event.getClearContent(),self.slice(self.indexOf(":")+1));if(!attachment)fail("invalid");
        const blob=await downloadEncryptedAttachment(attachment,{origin,serverName:self.slice(self.indexOf(":")+1),accessToken:c.getAccessToken()??"",signal:life.signal,fetchFn:fixedFetch});
        await currentScope(id,scope);active();return blob;
      }),
      messages:operation(async(id:string,includeRecovered=false)=>{
        await requireRecovery();
        const authorized=await currentScope(id,scope);
        const room=roomFor(id),roster=validatedScopedRoster(stateOf(room),self,id,authorized);
        // The SDK marks some recovered/forwarded keys as having uncertain origin. Never
        // call these verified, never render active content or attachments from them.
        const showGrey=includeRecovered && await rc.hasRestored(c);
        const result:SecureMessage[]=[];
        for(const e of room.getLiveTimeline().getEvents().slice(-100)) {
          if(e.getWireType()!==EventType.RoomMessageEncrypted || e.getWireContent().algorithm!==MEGOLM || e.getRoomId()!==id || !roster.includes(e.getSender()??""))continue;
          await c.decryptEventIfNeeded(e);
          const sender=e.getSender(),eventId=e.getId(),content=e.getClearContent();
          if(!sender||!eventId||e.isDecryptionFailure()||e.getType()!==EventType.RoomMessage)continue;
          const senderTrust=await api.getUserVerificationStatus(sender),info=await api.getEncryptionInfoForEvent(e);
          if(!senderTrust.isCrossSigningVerified()||senderTrust.needsUserApproval)continue;
          const grey=showGrey && info?.shieldColour===EventShieldColour.GREY && info.shieldReason===EventShieldReason.AUTHENTICITY_NOT_GUARANTEED;
          if(grey){if(content?.msgtype==="m.text" && typeof content.body==="string")result.push({id:eventId,sender,body:content.body,recovered:true});continue;}
          if(info?.shieldColour!==EventShieldColour.NONE)continue;
          if(content?.msgtype==="m.text" && typeof content.body==="string") result.push({id:eventId,sender,body:content.body});
          else {const file=readEncryptedAttachment(content,self.slice(self.indexOf(":")+1));if(file)result.push({id:eventId,sender,body:"",attachment:{name:file.name,size:file.size,mime:file.mime}});}
        }
        await currentScope(id,authorized);active();return result;
      }),
      startVerification:operation(async(id:string,peer:string)=>{
        await requireRecovery(true);const roster=await checkRoom(id);
        if(flow.busy||peer===self||!roster.includes(peer))fail("verification");
        await eligible(roster.filter(uid=>uid!==self),roster.length>2);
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
  } catch(e) {password="";initializing=false;await close();throw sanitized(e,"network");}
}
