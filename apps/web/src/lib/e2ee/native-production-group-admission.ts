import { z } from "zod";
import { fetchWithAdmissionQuota } from "./native-admission-cooldown";
import { readAdmissionStatus } from "./native-admission-read";
import { nativeProductionDmEnabled } from "./native-dm-config";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const members = z.array(id).max(4).refine(ids => ids.every((x,i) => i === 0 || x > ids[i-1]!));
const status = z.object({
  eligible:z.boolean(), mode:z.enum(["off","opt-in","ready","active"]),
  accountApproved:z.boolean(), ownApproved:z.boolean(), peerApproved:z.boolean(), acceptingNew:z.boolean(),
  converted:z.boolean(), rosterVersion:z.number().int().nonnegative().safe(), memberIds:members,
}).strict();
export type ProductionGroupAdmission = z.infer<typeof status>;
export const productionGroupEnabled = () => nativeProductionDmEnabled() && import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT === "true";
export const productionFilePreferenceEnabled = () => nativeProductionDmEnabled() && import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT === "true";
export class GroupPreferenceError extends Error {
  constructor(readonly code: "unavailable"|"step_up_required"|"stale") {super(code);}
}
type Endpoint = "production-group-admission"|"production-group-device-admission"|"production-group-consent"|"production-media-preference";
async function request(endpoint:Endpoint,owner:string,body:object,signal:AbortSignal,requestFetch:(url:URL,init:RequestInit)=>Promise<Response>=fetch){
  if(location.origin !== "https://www.incommon.rocks" || !globalThis.isSecureContext) throw new GroupPreferenceError("unavailable");
  const quota = endpoint === "production-media-preference" ? "media" : "group";
  const url = new URL("/api/secure-messages/mls/"+endpoint,location.origin);
  const res = await fetchWithAdmissionQuota(quota, requestFetch, url, {method:"POST",cache:"no-store",
    credentials:"same-origin",redirect:"error",referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json"},
    signal:AbortSignal.any([AbortSignal.timeout(15_000),signal]),body:JSON.stringify({expectedOwnerId:id.parse(owner),...body})});
  if(!res.ok){
    const error:unknown=res.status===403?await res.json().catch(()=>null):null;
    if(error && typeof error==="object" && "error" in error && error.error==="step_up_required")throw new GroupPreferenceError("step_up_required");
    throw new GroupPreferenceError(res.status===409?"stale":"unavailable");
  }
  return res.json() as Promise<unknown>;
}
function parseStatus(raw:unknown,owner:string){
  const value=status.parse(raw);
  if(value.eligible && (value.memberIds.length<2||!value.memberIds.includes(owner)) ||
      value.mode==="active" && !value.converted ||
      (value.mode==="ready"||value.mode==="active") && (!value.eligible || !value.ownApproved || !value.peerApproved)){
    throw new GroupPreferenceError("unavailable");
  }
  return value;
}
export async function readGroupAdmission(owner:string,conversation:string,signal:AbortSignal){
  return readAdmissionStatus(async (current, fetchStatus) =>
    parseStatus(await request("production-group-admission",owner,{conversationId:id.parse(conversation)},current,fetchStatus),owner), signal);
}
export async function writeGroupConsent(owner:string,conversation:string,seen:ProductionGroupAdmission,decision:"approve"|"withdraw",signal:AbortSignal){
  if(!seen.eligible || !seen.memberIds.includes(owner))throw new GroupPreferenceError("unavailable");
  return parseStatus(await request("production-group-consent",owner,{conversationId:id.parse(conversation),decision,
    rosterVersion:seen.rosterVersion,memberIds:seen.memberIds},signal),owner);
}
export async function checkGroupDeviceAdmission(owner:string,signal:AbortSignal){
  return readAdmissionStatus(async (current, fetchStatus) =>
    z.object({eligible:z.boolean()}).strict().parse(await request("production-group-device-admission",owner,{},current,fetchStatus)).eligible, signal);
}
export async function filePreference(owner:string,signal:AbortSignal,decision?:"approve"|"withdraw"){
  const schema = z.object({enabled:z.boolean()}).strict();
  if (decision !== undefined)
    return schema.parse(await request("production-media-preference",owner,{decision},signal)).enabled;
  return readAdmissionStatus(async (current, fetchStatus) =>
    schema.parse(await request("production-media-preference",owner,{},current,fetchStatus)).enabled, signal);
}
