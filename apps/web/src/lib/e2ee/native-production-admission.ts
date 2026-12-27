import { z } from "zod";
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
  const expectedOwnerId = id.parse(ownerId);
  const scope = conversationId === undefined ? {} : {conversationId: id.parse(conversationId)};
  // Consent endpoints are same-origin account operations, never an arbitrary
  // API URL or the cryptographic relay. No private message or key is sent.
  if (location.origin !== "https://www.incommon.rocks" || !globalThis.isSecureContext)
    throw new ProductionAdmissionError("unavailable");
  const response = await requestFetch(new URL("/api/secure-messages/mls/" + endpoint, location.origin), {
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
export function readProductionAdmission(ownerId: string, conversationId?: string, signal?: AbortSignal) {
  return readAdmissionStatus((current, fetchStatus) =>
    request("production-admission", ownerId, conversationId, undefined, current, undefined, fetchStatus),
    signal, status => !status.eligible);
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
