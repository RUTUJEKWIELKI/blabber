import { z } from "zod";
import { fetchWithAdmissionQuota } from "./native-admission-cooldown";
import { readAdmissionStatus } from "./native-admission-read";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const admissionSchema = z.object({
  eligible: z.boolean(),
  mode: z.enum(["off", "opt-in", "ready", "active"]),
  accountApproved: z.boolean(),
  accountWideDm: z.boolean(),
  ownApproved: z.boolean(),
  peerApproved: z.boolean(),
  acceptingNew: z.boolean(),
}).strict();
export type ProductionAdmission = z.infer<typeof admissionSchema>;
export class ProductionAdmissionError extends Error {
  constructor(readonly code: "unavailable" | "step_up_required" | "pending_legacy_writes") { super(code); }
}

/** The caller already selected the ordinary thread branch. Pending invitations,
 * a missing peer in the roster or a partially loaded legacy transport never
 * exempt a private DM from checking the account's outgoing-write policy. */
export function requiresProductionDmAdmission(
  enabled:boolean, room:{type:string;isPublic?:boolean}
) {
  return enabled && room.type==="dm" && room.isPublic!==true;
}

async function request(
  endpoint: "production-admission" | "production-consent" | "production-prepare",
  ownerId: string,
  conversationId?: string,
  decision?: "approve" | "withdraw",
  signal?: AbortSignal,
  accountScope?: "all-private-dms-v1",
  requestFetch: (url: URL, init: RequestInit) => Promise<Response> = fetch,
): Promise<ProductionAdmission> {
  if (endpoint !== "production-admission") starting.clear(); // A subsequent read starts after this mutation.
  const expectedOwnerId = id.parse(ownerId);
  const scope = conversationId === undefined ? {} : {conversationId: id.parse(conversationId)};
  // Consent endpoints are same-origin account operations, never an arbitrary
  // API URL or the cryptographic relay. No private message or key is sent.
  if (location.origin !== "https://www.incommon.rocks" || !globalThis.isSecureContext)
    throw new ProductionAdmissionError("unavailable");
  const url = new URL("/api/secure-messages/mls/" + endpoint, location.origin);
  const response = await fetchWithAdmissionQuota("dm", requestFetch, url, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    credentials: "same-origin", redirect: "error", cache: "no-store",
    referrerPolicy: "no-referrer",
    body: JSON.stringify({expectedOwnerId, accountDefaultsVersion:1, ...scope, ...(decision ? {decision} : {}), ...(accountScope ? {scope: accountScope} : {})}),
    signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]),
  });
  if (!response.ok) {
    if (response.status === 403 && endpoint === "production-consent") {
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === "object" && "error" in body && body.error === "step_up_required")
        throw new ProductionAdmissionError("step_up_required");
    }
    if (response.status === 409 && endpoint === "production-consent" && accountScope === "all-private-dms-v1") {
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === "object" && "error" in body && body.error === "pending_legacy_writes")
        throw new ProductionAdmissionError("pending_legacy_writes");
    }
    throw new ProductionAdmissionError("unavailable");
  }
  return admissionSchema.parse(await response.json());
}
// An authoritative redacted denial is also returned while a concurrent
// admission transaction holds a SKIP LOCKED owner/room row. Re-read only
// this read-only operation with bounded backoff; never turn a denial into
// a success ourselves, retry a mutation, or ignore an abort.
type Start = { controller: AbortController; response: Promise<ProductionAdmission>; waiting: number };
const starting = new Map<string, Start>();
// The full thread and mini-chat may mount together. Share only identical
// reads started in the same synchronous turn, not results from an earlier
// render, navigation, mutation or document. Each observer can cancel alone.
export async function readProductionAdmission(ownerId: string, conversationId?: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const scope = JSON.stringify([id.parse(ownerId), conversationId === undefined ? null : id.parse(conversationId)]);
  let start = starting.get(scope);
  if (!start || start.controller.signal.aborted) {
    const controller = new AbortController();
    const response = readAdmissionStatus((current, fetchStatus) =>
      request("production-admission", ownerId, conversationId, undefined, current, undefined, fetchStatus),
      controller.signal, status => !status.eligible);
    start = {controller,response,waiting:0};
    starting.set(scope,start);
    // Drop before the first result can be consumed; this is not a cache.
    queueMicrotask(() => { if (starting.get(scope) === start) starting.delete(scope); });
  }
  const task = start;
  task.waiting++;
  return new Promise<ProductionAdmission>((resolve,reject) => {
    let attached = true;
    const finish = () => {
      if (!attached) return false;
      attached = false;
      signal?.removeEventListener("abort",abort);
      task.waiting--;
      return true;
    };
    const abort = () => {
      if (!finish()) return;
      if (!task.waiting) task.controller.abort(signal?.reason);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort",abort,{once:true});
    task.response.then(value => { if (finish()) resolve(value); },error => { if (finish()) reject(error); });
    if (signal?.aborted) abort();
  });
}
export function writeProductionConsent(ownerId: string, conversationId: string | undefined, decision: "approve" | "withdraw", signal?: AbortSignal) {
  return request("production-consent", ownerId, conversationId, decision, signal);
}

/** Explicit account-wide intent is never inferred from an older account or room opt-in. */
export function approveProductionDmDefault(ownerId: string, signal?: AbortSignal) {
  return request("production-consent",ownerId,undefined,"approve",signal,"all-private-dms-v1");
}

/** Idempotently apply already granted defaults for this one eligible DM.
 * No signing, local key access, enrollment or irreversible cutover occurs here. */
export function prepareProductionConversation(ownerId:string,conversationId:string,signal?:AbortSignal) {
  return request("production-prepare",ownerId,conversationId,undefined,signal);
}
