import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { assertCutoverGateway } from "./secure-cutover-gateway";

const MAX_LIFETIME_MS = 10 * 60_000;
const LOCALPART = /^ic_[a-f0-9]{32}$/;
export class InboxFault extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export function rejectInbox(status: number, code: string): never { throw new InboxFault(status, code); }

/** Pin browser-side issuance to one configured origin, not every CORS peer. */
export function inboxWebOrigin(allowed:readonly string[], env:NodeJS.ProcessEnv):string {
  const value=env.E2EE_MATRIX_WEB_ORIGIN ?? (allowed.length===1 ? allowed[0] : undefined);
  if (!value || !allowed.includes(value)) throw new Error("INVALID_SECURE_INBOX_WEB_ORIGIN");
  const u=new URL(value);
  if (u.origin!==value || !(u.protocol==="https:" || (env.NODE_ENV!=="production" && u.protocol==="http:" &&
    ["localhost","127.0.0.1"].includes(u.hostname)))) throw new Error("INVALID_SECURE_INBOX_WEB_ORIGIN");
  return value;
}

export interface InboxRelay {
  readonly publicOrigin:string;
  newId(): string;
  register(mxid: string): Promise<void>;
  login(mxid: string, deviceId: string): Promise<string>;
  revokeAll(mxid: string): Promise<void>;
  /** Create and permanently seal one empty room for an approved, server-derived roster. */
  createSealedRoom?(creator: string, roster: readonly string[], generationRef: string): Promise<string>;
}

const GROUP_KEY = "rocks.incommon.private_group.v1";
const GENERATION_KEY = "rocks.incommon.conversation_generation.v1";
function sealedPowers() {
  return {
    users:{}, users_default:0, events:{"m.room.encrypted":0}, events_default:100,
    state_default:100, invite:100, kick:100, ban:100, redact:100,
    notifications:{room:100},
  };
}
const roomPolicy = [
  {type:"m.room.join_rules",state_key:"",content:{join_rule:"invite"}},
  {type:"m.room.encryption",state_key:"",content:{algorithm:"m.megolm.v1.aes-sha2"}},
  {type:"m.room.history_visibility",state_key:"",content:{history_visibility:"joined"}},
  {type:"m.room.guest_access",state_key:"",content:{guest_access:"forbidden"}},
];
/** Read the authoritative state back. An upstream success alone is not evidence that the room was sealed. */
function validateSealedRoom(state: unknown, creator:string, roster: readonly string[], generationRef:string) {
  if (!Array.isArray(state)) return rejectInbox(503,"unavailable");
  const events=state;
  function singleton(type:string) {
    const matches=events.filter(item=>item&&item.type===type&&item.state_key==="");
    if(matches.length!==1 || !matches[0].content || typeof matches[0].content!=="object") return rejectInbox(503,"unavailable");
    return matches[0].content;
  }
  const creation=singleton("m.room.create");
  if(creation.room_version!=="11" || creation["m.federate"]!==false ||
    creation[GENERATION_KEY]!==generationRef || !isDeepStrictEqual(creation[GROUP_KEY],roster) ||
    Object.hasOwn(creation,"type") || Object.hasOwn(creation,"predecessor") ||
    Object.hasOwn(creation,"rocks.incommon.private_pair.v1")) rejectInbox(503,"unavailable");
  for(const policy of roomPolicy) if(!isDeepStrictEqual(singleton(policy.type),policy.content)) rejectInbox(503,"unavailable");
  if(!isDeepStrictEqual(singleton("m.room.power_levels"),sealedPowers())) rejectInbox(503,"unavailable");
  if(events.some(item=>item?.type==="m.room.third_party_invite")) rejectInbox(503,"unavailable");
  const members=events.filter(item=>item?.type==="m.room.member");
  if(members.length!==roster.length || !isDeepStrictEqual(members.map(item=>item.state_key).sort(),roster) ||
    members.some(item=>item.state_key===creator?item.content?.membership!=="join":!["invite","join"].includes(item.content?.membership))) rejectInbox(503,"unavailable");
}

/** Server-only, deployment-configured AS namespace. The browser never chooses a target host, MXID or device. */
export function createInboxRelay(env: NodeJS.ProcessEnv, request: typeof fetch = fetch): InboxRelay | undefined {
  if (env.E2EE_MATRIX_BOUND_ENABLED !== "true") return undefined;
  const publicOrigin=env.E2EE_MATRIX_PUBLIC_ORIGIN ?? "";
  const pub=new URL(publicOrigin);
  if (pub.origin!==publicOrigin || !(pub.protocol==="https:" || (env.NODE_ENV!=="production" && pub.protocol==="http:" &&
    ["127.0.0.1","localhost","[::1]"].includes(pub.hostname)))) throw new Error("INVALID_SECURE_INBOX_PUBLIC_ORIGIN");
  const serverName = env.E2EE_MATRIX_SERVER_NAME ?? "";
  if (serverName.length > 200 || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]+$/.test(serverName)) throw new Error("INVALID_SECURE_INBOX_SERVER");
  const base = new URL(env.E2EE_MATRIX_INTERNAL_ORIGIN ?? "");
  if (base.username || base.password || base.pathname !== "/" || base.hash || base.search ||
      !(base.protocol === "https:" || (env.NODE_ENV !== "production" && base.protocol === "http:" &&
        ["127.0.0.1","localhost"].includes(base.hostname)))) throw new Error("INVALID_SECURE_INBOX_ORIGIN");
  if (env.E2EE_MATRIX_AS_TOKEN_FILE && env.E2EE_MATRIX_AS_TOKEN) throw new Error("AMBIGUOUS_SECURE_INBOX_SERVICE_CREDENTIAL");
  const serviceToken = env.E2EE_MATRIX_AS_TOKEN_FILE
    ? readFileSync(env.E2EE_MATRIX_AS_TOKEN_FILE, "utf8").trim() : env.E2EE_MATRIX_AS_TOKEN ?? "";
  if (!/^[a-zA-Z0-9_-]{43,256}$/.test(serviceToken)) throw new Error("INVALID_SECURE_INBOX_SERVICE_CREDENTIAL");

  const newId = () => "@ic_" + randomUUID().replaceAll("-", "") + ":" + serverName;
  function localpart(mxid: string) {
    const [name, server, ...rest] = mxid.slice(1).split(":");
    if (!mxid.startsWith("@") || !LOCALPART.test(name ?? "") || server !== serverName || rest.length)
      return rejectInbox(503, "unavailable");
    return name;
  }
  async function call(path:string, token:string, method:"GET"|"POST"|"PUT", body?:unknown):Promise<unknown> {
    const response = await request(base.origin + "/_matrix/client/v3/" + path, {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      redirect:"error", cache:"no-store", credentials:"omit", ...(body===undefined?{}:{body:JSON.stringify(body)}), signal:AbortSignal.timeout(3500),
    });
    if (!response.ok) { await response.body?.cancel(); return response.status===429 ? rejectInbox(429,"rate_limited") : rejectInbox(503,"unavailable"); }
    // This fixed private upstream returns small standard JSON objects. Never relay its payload or exceptions.
    const reader=response.body?.getReader();
    if (!reader) return rejectInbox(503,"unavailable");
    const chunks:Uint8Array[]=[];let total=0;
    try {
      while(true) {
        const {done,value}=await reader.read(); if(done) break;
        total+=value.byteLength; if(total>32_768) {await reader.cancel();return rejectInbox(503,"unavailable");}
        chunks.push(value);
      }
    } finally {reader.releaseLock();}
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  async function post(path: "register"|"login"|"logout/all"|"logout"|"createRoom", token: string, body: unknown) {
    return await call(path,token,"POST",body) as {user_id?:string;device_id?:string;access_token?:string;refresh_token?:string;expires_in_ms?:number;room_id?:string};
  }
  async function login(mxid: string, deviceId: string) {
    localpart(mxid);
    const r = await post("login", serviceToken, {type:"m.login.application_service",identifier:{type:"m.id.user",user:mxid},
      device_id:deviceId, initial_device_display_name:"Incommon", refresh_token:false});
    if (r.user_id !== mxid || r.device_id !== deviceId || typeof r.access_token!=="string" || !r.access_token || r.access_token.length>4096 || r.access_token === serviceToken ||
        r.refresh_token || !Number.isSafeInteger(r.expires_in_ms) || r.expires_in_ms! <= 0 || r.expires_in_ms! > MAX_LIFETIME_MS)
      return rejectInbox(503,"unavailable");
    return r.access_token;
  }
  return {
    publicOrigin, newId, login,
    async register(mxid) {
      // Only a freshly successful registration establishes ownership. An "already exists" result never establishes a binding.
      const r = await post("register", serviceToken, {type:"m.login.application_service", username:localpart(mxid), inhibit_login:true});
      if (r.user_id !== mxid || r.access_token || r.refresh_token) rejectInbox(503,"unavailable");
    },
    async revokeAll(mxid) {
      const session = await login(mxid, "INC_" + randomUUID());
      await post("logout/all", session, {});
    },
    async createSealedRoom(creator, roster, generationRef) {
      localpart(creator);
      if(roster.length<2 || roster.length>8 || new Set(roster).size!==roster.length || !roster.includes(creator) ||
        !/^[A-Za-z0-9_-]{43}$/.test(generationRef)) return rejectInbox(503,"unavailable");
      for(const member of roster) localpart(member);
      // Avoid activating while the configured public gateway still exposes
      // the original pilot's unmanaged send route.
      await assertCutoverGateway(publicOrigin,request);
      const members=[...roster].sort();
      // The short-lived broker device creates room metadata only. It never uploads keys,
      // sends message events or receives the clients' session keys.
      const token=await login(creator,"INC_"+randomUUID());
      try {
        const {room_id:roomId}=await post("createRoom",token,{
          visibility:"private",preset:"private_chat",room_version:"11",is_direct:members.length===2,
          creation_content:{"m.federate":false,[GROUP_KEY]:members,[GENERATION_KEY]:generationRef},
          invite:members.filter(id=>id!==creator),
          power_level_content_override:{...sealedPowers(),users:{[creator]:100}},
          initial_state:roomPolicy,
        });
        if(typeof roomId!=="string" || roomId.length>255 || !/^![A-Za-z0-9_-]+:[a-z0-9.-]+$/.test(roomId) ||
          roomId.slice(roomId.indexOf(":")+1)!==serverName) return rejectInbox(503,"unavailable");
        const path="rooms/"+encodeURIComponent(roomId)+"/state";
        const sealed=await call(path+"/m.room.power_levels",token,"PUT",sealedPowers()) as {event_id?:unknown};
        if(typeof sealed?.event_id!=="string" || !sealed.event_id) return rejectInbox(503,"unavailable");
        validateSealedRoom(await call(path,token,"GET"),creator,members,generationRef);
        return roomId;
      } finally {
        // Log out only the broker's temporary device; never discard users' unrelated sessions.
        // A logout failure must not hand the room to Incommon as an activated generation.
        await post("logout",token,{});
      }
    },
  };
}
