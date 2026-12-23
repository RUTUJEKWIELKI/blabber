import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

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
  async function post(path: "register"|"login"|"logout/all", token: string, body: unknown) {
    const response = await request(base.origin + "/_matrix/client/v3/" + path, {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      redirect:"error", cache:"no-store", credentials:"omit", body:JSON.stringify(body), signal:AbortSignal.timeout(3500),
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
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as {user_id?:string;device_id?:string;access_token?:string;refresh_token?:string;expires_in_ms?:number};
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
  };
}
