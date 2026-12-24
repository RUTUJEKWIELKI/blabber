import { getServerOrigin } from "@/lib/server-url";
import { GENERATION_REF, MXID, type MappedRoom } from "./policy";

export type SecureConversationState = "unrequested" | "pending" | "active" | "paused" | "invalidated" | "unsupported";
export interface SecureConversationStatus {
  conversationId: string;
  epoch: number | null;
  state: SecureConversationState;
  plaintextClosed: boolean;
  memberCount: number;
  consentCount: number;
  consented: boolean;
  roomId: string | null;
  generationRef: string | null;
  mxids?: string[];
}
type OwnerContext = {conversationId:string; expectedOwnerId:string};
type ConsentContext = OwnerContext & {epoch?:number; agree?:boolean};
type BoundContext = OwnerContext & {deviceBinding:string};
const idPattern=/^[A-Za-z0-9_-]{1,255}$/;
const roomPattern=/^![A-Za-z0-9._~+\/=:-]{1,254}$/;
const states=new Set<SecureConversationState>(["unrequested","pending","active","paused","invalidated","unsupported"]);
function invalid():never {throw new Error("invalid");}
function count(value:unknown):value is number {return Number.isSafeInteger(value) && Number(value)>=0;}

/** Metadata and counts are not authorization. Mapping requires a bound response, plus SDK room state checks. */
export function parseSecureConversationStatus(value:unknown,expectedId:string,allowMapping=false):SecureConversationStatus {
  if(!value || typeof value!=="object" || Array.isArray(value))invalid();
  const r=value as Record<string,unknown>;
  if(r.conversationId!==expectedId || typeof r.state!=="string" || !states.has(r.state as SecureConversationState) ||
      !(r.epoch===null || count(r.epoch) && r.epoch>=1) || typeof r.plaintextClosed!=="boolean" ||
      !count(r.memberCount) || !count(r.consentCount) || r.consentCount>r.memberCount || typeof r.consented!=="boolean")invalid();
  if(r.state==="active" && (!r.plaintextClosed || r.epoch===null || r.memberCount<2 || r.memberCount>8 ||
      r.consentCount!==r.memberCount || !r.consented))invalid();
  const roomId=r.roomId??null, generationRef=r.generationRef??null;
  if(roomId!==null || generationRef!==null || r.mxids!==undefined) {
    if(!allowMapping || r.state!=="active" || !r.plaintextClosed || !count(r.epoch) ||
        typeof roomId!=="string" || !roomPattern.test(roomId) ||
        typeof generationRef!=="string" || !GENERATION_REF.test(generationRef) ||
        !Array.isArray(r.mxids) || r.mxids.length<2 || r.mxids.length>8 || r.mxids.length!==r.memberCount ||
        r.consentCount!==r.memberCount || !r.consented ||
        ![...r.mxids].every(id=>typeof id==="string" && id.length<=255 && MXID.test(id)) ||
        new Set(r.mxids).size!==r.mxids.length)invalid();
    return {conversationId:expectedId,epoch:r.epoch,state:r.state,plaintextClosed:true,memberCount:r.memberCount,
      consentCount:r.consentCount,consented:true,roomId,generationRef,mxids:[...r.mxids].sort()};
  }
  return {conversationId:expectedId,epoch:r.epoch as number|null,state:r.state as SecureConversationState,
    plaintextClosed:r.plaintextClosed,memberCount:r.memberCount,consentCount:r.consentCount,consented:r.consented,roomId:null,generationRef:null};
}

async function action(action:"status"|"request"|"consent"|"activate"|"restart",payload:OwnerContext & {epoch?:number;agree?:boolean;deviceBinding?:string;confirm?:"restart_secure_conversation"},signal?:AbortSignal) {
  if(!idPattern.test(payload.conversationId)||!idPattern.test(payload.expectedOwnerId))invalid();
  const url=new URL(`${getServerOrigin()}/api/secure-messages/conversations/${action}`,location.origin);
  const local=(host:string)=>["localhost","127.0.0.1","[::1]"].includes(host);
  if(url.origin!==location.origin && !(url.protocol==="http:" && location.protocol==="http:" && local(url.hostname)&&local(location.hostname)))throw new Error("unavailable");
  if(payload.deviceBinding!==undefined && !/^[A-Za-z0-9_-]{43}$/.test(payload.deviceBinding))invalid();
  if((action==="consent"||action==="activate"||action==="restart") && (!count(payload.epoch)||payload.epoch<1))invalid();
  if(action==="consent"&&typeof payload.agree!=="boolean")invalid();
  const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload),
    credentials:"include",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store",
    signal:AbortSignal.any([AbortSignal.timeout(25_000),...(signal?[signal]:[])])});
  if(!response.ok){
    if(response.status===403){
      const error:unknown=await response.json().catch(()=>null);
      if(error&&typeof error==="object"&&"error" in error&&error.error==="step_up_required")throw new Error("step_up_required");
      throw new Error("signin-failed");
    }
    if(response.status===401)throw new Error("signin-failed");
    if(response.status===409)throw new Error("unsupported-room");
    throw new Error("network");
  }
  return parseSecureConversationStatus(await response.json(),payload.conversationId,payload.deviceBinding!==undefined);
}
export function secureConversationStatus(conversationId:string,expectedOwnerId:string,signal?:AbortSignal) {
  return action("status",{conversationId,expectedOwnerId},signal);
}
export function secureConversationAction(kind:"request"|"consent",payload:ConsentContext,signal?:AbortSignal) {
  return kind==="request" ? action(kind,{conversationId:payload.conversationId,expectedOwnerId:payload.expectedOwnerId},signal) :
    action(kind,{conversationId:payload.conversationId,expectedOwnerId:payload.expectedOwnerId,epoch:payload.epoch,agree:payload.agree},signal);
}
export function boundConversationStatus(payload:BoundContext,signal?:AbortSignal) {return action("status",payload,signal);}
export function activateBoundConversation(payload:BoundContext & {epoch:number},signal?:AbortSignal){return action("activate",payload,signal);}
export function restartBoundConversation(payload:BoundContext & {epoch:number},signal?:AbortSignal){
  return action("restart",{...payload,confirm:"restart_secure_conversation"},signal);
}

/** The caller's enrolled Matrix identity must actually occur in the DB-confirmed generation. */
export function mappedRoomFromStatus(s:SecureConversationStatus,self:string):MappedRoom|null {
  if(s.state!=="active")return null;
  if(!s.roomId || !s.generationRef || !s.mxids?.includes(self))throw new Error("unsupported-room");
  const host=self.slice(self.indexOf(":"));
  if(!s.mxids.every(id=>id.slice(id.indexOf(":"))===host))throw new Error("unsupported-room");
  return {roomId:s.roomId,generationRef:s.generationRef,roster:[...s.mxids].sort()};
}
