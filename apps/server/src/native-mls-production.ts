import type { Database } from "@blabber/db";

const canonical = "https://www.incommon.rocks";
const prefix = "E2EE_NATIVE_MLS_";
const required = ["DEVICE_PILOT", "DM_PILOT", "DM_RESTART_PILOT", "GROUP_PILOT"];
const forbidden = ["PREVIEW_PILOT", "HISTORY_ARCHIVE_PILOT", "MEDIA_PILOT", "GROUP_MEDIA_PILOT",
  "CUTOVER_PILOT", "REQUIRED_PILOT", "EXISTING_POLICY_PILOT", "V3_CAPACITY_16_PILOT"];
const vercelHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/;
const disabled = (value: string | undefined) => !value || value === "false";

/** Separate, narrowly scoped hosted text candidate. This is only an ingress
 * configuration check, not authority to enroll a device or access a room.
 * The ordinary API and local/preview candidate admissions remain unchanged. */
export function nativeMlsProductionPilotOrigin(env: NodeJS.ProcessEnv, allowed: readonly string[], authOrigin: string): string | undefined {
  return productionOrigin(env, allowed, authOrigin, "PRODUCTION_PILOT", "PRODUCTION_DM_PILOT");
}

/** Separate ordinary-DM lifecycle. Do not mount the previous single-room
 * text candidate simultaneously or widen legacy/global-policy admission. */
export function nativeMlsProductionDmOrigin(env: NodeJS.ProcessEnv, allowed: readonly string[], authOrigin: string): string | undefined {
  return productionOrigin(env, allowed, authOrigin, "PRODUCTION_DM_PILOT", "PRODUCTION_PILOT");
}

function productionOrigin(env: NodeJS.ProcessEnv, allowed: readonly string[], authOrigin: string, selected: string, competing: string): string | undefined {
  // Optional hosted capabilities extend only ordinary production. Neither a
  // malformed value nor a stale one-room-cohort flag may select that audience.
  for (const capability of ["PRODUCTION_GROUP_PILOT", "PRODUCTION_MEDIA_PILOT"]) {
    const value = env[prefix + capability];
    if (!disabled(value) && (value !== "true" || selected !== "PRODUCTION_DM_PILOT")) return;
  }
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production" || env.NODE_ENV !== "production" ||
    (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== "production") ||
    !vercelHost.test(env.VERCEL_URL ?? "") ||
    env[prefix + "WEB_ORIGIN"] !== canonical || authOrigin !== canonical || !allowed.includes(canonical) ||
    env[prefix + selected] !== "true" || !disabled(env[prefix + competing]) ||
    !required.every(flag => env[prefix + flag] === "true") ||
    !forbidden.every(flag => disabled(env[prefix + flag])) ||
    env[prefix + "PREVIEW_DB_ID"] || env[prefix + "PREVIEW_AUTH_SECRET"] ||
    !disabled(env.E2EE_MATRIX_BOUND_ENABLED) || !disabled(env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED)) return;
  return canonical;
}

/** Do not use proxy-computed hostname or X-Forwarded-Host. The routed
 * canonical HTTP authority and browser Origin must both match; the session
 * check, signed proof and durable cohort are still independently necessary. */
export function nativeMlsProductionRequestHost(host: unknown): boolean {
  return host === new URL(canonical).host;
}

/** PostgreSQL is the authority for the one explicitly provisioned room and
 * its exact two current owners. All checks occur inside the operation's
 * transaction, locking eligibility and policy through its commit. No
 * preview marker, auth secret or browser claim grants eligibility. */
export async function nativeMlsProductionRoomAllowed(tx: Pick<Database, "$queryRaw">, ownerId: string, conversationId?: string): Promise<boolean> {
  if (!conversationId) {
    const rooms = await tx.$queryRaw<{ conversationId: string }[]>`
      SELECT "conversationId" FROM public.native_mls_production_text_cohort
      WHERE id='private-dm-v1' AND active AND ("firstOwnerId"=${ownerId} OR "secondOwnerId"=${ownerId})`;
    if (rooms.length !== 1) return false;
    conversationId = rooms[0]!.conversationId;
  }
  const rows = await tx.$queryRaw<{ allowed: boolean }[]>`
    SELECT public.incommon_native_production_text_allowed(${conversationId},${ownerId}) AS allowed`;
  return rows.length === 1 && rows[0]!.allowed === true;
}
