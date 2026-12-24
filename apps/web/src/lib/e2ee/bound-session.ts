import { getServerOrigin } from "@/lib/server-url";
import { MXID, normalizedHomeserver } from "./policy";

export interface BoundSession { userId: string; deviceId: string; accessToken: string; deviceBinding: string; homeserverOrigin:string }
const bindingPattern = /^[A-Za-z0-9_-]{43}$/;
const devicePattern = /^INC_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const endpoint = (suffix: "session" | "reset" | "peer" | "check") => `${getServerOrigin()}/api/secure-messages/${suffix}`;

async function call(suffix: Parameters<typeof endpoint>[0], payload: object, signal?: AbortSignal): Promise<unknown> {
  // The account session belongs only to Incommon, never the Matrix origin.
  const url = new URL(endpoint(suffix), location.origin);
  if (url.origin !== location.origin && !(location.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) &&
      url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw new Error("unavailable");
  const res = await fetch(url, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload),
    credentials:"include",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store",signal:AbortSignal.any([AbortSignal.timeout(25_000),...(signal?[signal]:[])])});
  if (!res.ok) {
    if (res.status===401 || res.status===403) throw new Error("signin-failed");
    if (res.status===409) throw new Error("device-binding-invalid");
    throw new Error("network");
  }
  return res.json();
}
export function parseBoundSession(raw: unknown,expectedHomeserverOrigin:string): BoundSession {
  if (!raw || typeof raw!=="object") throw new Error("signin-failed");
  const v=raw as Record<string,unknown>;
  if (typeof v.userId!=="string" || !MXID.test(v.userId) || v.userId.length>255 || typeof v.deviceId!=="string" || !devicePattern.test(v.deviceId) ||
      typeof v.deviceBinding!=="string" || !bindingPattern.test(v.deviceBinding) || typeof v.homeserverOrigin!=="string" || v.homeserverOrigin!==normalizedHomeserver(expectedHomeserverOrigin) || typeof v.accessToken!=="string" || !v.accessToken || v.accessToken.length>4096) throw new Error("signin-failed");
  return {userId:v.userId,deviceId:v.deviceId,accessToken:v.accessToken,deviceBinding:v.deviceBinding,homeserverOrigin:v.homeserverOrigin};
}
export async function connectBound(expectedOwnerId:string,expectedHomeserverOrigin:string,binding: string|null, signal?:AbortSignal):Promise<BoundSession> {
  if(binding !== null && !bindingPattern.test(binding))throw new Error("device-binding-invalid");
  if(!expectedOwnerId || expectedOwnerId.length>255)throw new Error("signin-failed");
  const session=parseBoundSession(await call("session",{expectedOwnerId,expectedHomeserverOrigin:normalizedHomeserver(expectedHomeserverOrigin),...(binding?{deviceBinding:binding}:{})},signal),expectedHomeserverOrigin);
  // A reconnect is not an implicit new-device enrollment.
  if(binding !== null && session.deviceBinding!==binding) throw new Error("device-binding-invalid");
  return session;
}
export async function resetBound(expectedUserId:string,expectedHomeserverOrigin:string,signal?:AbortSignal):Promise<BoundSession> {
  if(expectedUserId.length>255 || !MXID.test(expectedUserId))throw new Error("invalid");
  const next=parseBoundSession(await call("reset",{expectedUserId,confirm:"reset_secure_inbox",expectedHomeserverOrigin:normalizedHomeserver(expectedHomeserverOrigin)},signal),expectedHomeserverOrigin);
  // A successful generation reset must never reopen the former identity and history.
  if(next.userId===expectedUserId) throw new Error("reset-blocked");
  return next;
}
export async function checkBound(binding:string,signal?:AbortSignal):Promise<void>{
  if(!bindingPattern.test(binding))throw new Error("device-binding-invalid");
  const r=await call("check",{deviceBinding:binding},signal) as {active?:unknown};
  if(r?.active!==true)throw new Error("signin-failed");
}
export async function resolveBoundPeer(username:string,signal?:AbortSignal):Promise<string>{
  const name=username.trim().replace(/^@/,"").toLowerCase();
  if(!/^[a-z0-9_]{2,30}$/.test(name))throw new Error("invalid");
  const r=await call("peer",{username:name},signal) as {userId?:unknown};
  if(typeof r?.userId!=="string"||r.userId.length>255||!MXID.test(r.userId))throw new Error("invalid");
  return r.userId;
}

/** Reject a stale, retired, blocked or unauthorized roster for the current Incommon account. */
export async function checkBoundPeers(userIds: readonly string[], group:boolean,signal?:AbortSignal):Promise<void>{
  const ids=[...new Set(userIds)].sort();
  if(!ids.length || ids.length>7 || ids.length!==userIds.length || ids.some(id=>!MXID.test(id)||id.length>255))throw new Error("invalid");
  const result=await call("peer",{userIds:ids,...(group?{group:true}:{})},signal) as {userIds?:unknown};
  if(!Array.isArray(result?.userIds)||result.userIds.length!==ids.length||[...result.userIds].sort().some((id,i)=>id!==ids[i]))throw new Error("unverified");
}
