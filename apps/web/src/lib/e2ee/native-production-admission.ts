import { z } from "zod";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const admissionSchema = z.object({
  eligible: z.boolean(),
  mode: z.enum(["off", "opt-in", "ready", "active"]),
  accountApproved: z.boolean(),
  ownApproved: z.boolean(),
  peerApproved: z.boolean(),
  acceptingNew: z.boolean(),
}).strict();
export type ProductionAdmission = z.infer<typeof admissionSchema>;
export class ProductionAdmissionError extends Error {
  constructor(readonly code: "unavailable" | "step_up_required") { super(code); }
}

async function request(
  endpoint: "production-admission" | "production-consent",
  ownerId: string,
  conversationId?: string,
  decision?: "approve" | "withdraw",
  signal?: AbortSignal,
): Promise<ProductionAdmission> {
  const expectedOwnerId = id.parse(ownerId);
  const scope = conversationId === undefined ? {} : {conversationId: id.parse(conversationId)};
  // Consent endpoints are same-origin account operations, never an arbitrary
  // API URL or the cryptographic relay. No private message or key is sent.
  if (location.origin !== "https://www.incommon.rocks" || !globalThis.isSecureContext)
    throw new ProductionAdmissionError("unavailable");
  const response = await fetch(new URL("/api/secure-messages/mls/" + endpoint, location.origin), {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    credentials: "same-origin", redirect: "error", cache: "no-store",
    referrerPolicy: "no-referrer",
    body: JSON.stringify({expectedOwnerId, ...scope, ...(decision ? {decision} : {})}),
    signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(signal ? [signal] : [])]),
  });
  if (!response.ok) {
    if (response.status === 403 && endpoint === "production-consent") {
      const body: unknown = await response.json().catch(() => null);
      if (body && typeof body === "object" && "error" in body && body.error === "step_up_required")
        throw new ProductionAdmissionError("step_up_required");
    }
    throw new ProductionAdmissionError("unavailable");
  }
  return admissionSchema.parse(await response.json());
}
export function readProductionAdmission(ownerId: string, conversationId?: string, signal?: AbortSignal) {
  return request("production-admission", ownerId, conversationId, undefined, signal);
}
export function writeProductionConsent(ownerId: string, conversationId: string | undefined, decision: "approve" | "withdraw", signal?: AbortSignal) {
  return request("production-consent", ownerId, conversationId, decision, signal);
}
