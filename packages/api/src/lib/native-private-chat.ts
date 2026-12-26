import { TRPCError } from "@trpc/server";
import type { Database } from "@blabber/db";
import type { NativePreviewBirthCapability } from "../context";

/** Persistent creation policy, not a feature flag or user input. Missing
 * schema/policy is unavailable rather than an implicit plaintext fallback. */
export async function nativeCreationPolicyEnabled(db: Pick<Database, "$queryRaw">): Promise<boolean> {
  const rows = await db.$queryRaw<{ enabled: boolean }[]>`
    SELECT enabled FROM "native_mls_creation_policy" WHERE id='private-human' FOR SHARE
  `;
  if (rows.length !== 1 || typeof rows[0]?.enabled !== "boolean") {
    throw new TRPCError({ code: "PRECONDITION_FAILED" });
  }
  return rows[0].enabled;
}

export type ChatTransport = "legacy" | "matrix" | "native" | "native-required" | "native-policy-required";

/** Only creation of a new eligible ordinary private conversation consults
 * the policy. Existing threads retain their own immutable transport. The
 * capability is set by the server, never from a mutation's input. */
export async function privateChatBirth(
  db: Pick<Database, "$queryRaw">,
  nativePrivateChatRequired: boolean | undefined,
  explicitlyRequireNative = false,
  preview?: NativePreviewBirthCapability,
): Promise<{ transport: ChatTransport; data:
  | { plaintextWritesClosed: true; nativeMlsRequired: { create: Record<string, never> } }
  | { plaintextWritesClosed: true; secureConversation: { create: Record<string, never> } }
  | Record<string, never> }> {
  if (await nativeCreationPolicyEnabled(db)) {
    const env = process.env;
    if (nativePrivateChatRequired !== true || env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED === "true") {
      throw new TRPCError({ code: "PRECONDITION_FAILED" });
    }
    const local = ["test", "development"].includes(env.NODE_ENV ?? "") && !["production", "preview"].includes(env.VERCEL_ENV ?? "");
    // The preview-specific capability is constructed solely by the server's
    // authenticated origin/proof gate. Also prove marker, role and DB live
    // in the same transaction that locks the durable birth policy. A copied
    // environment variable, browser request, or stale static preview build
    // can never authorize a birth alone.
    const isolatedPreview = !local && preview && env.VERCEL === "1" && env.VERCEL_ENV === "preview" && env.NODE_ENV === "production" &&
      env.E2EE_NATIVE_MLS_PREVIEW_PILOT === "true" && env.E2EE_NATIVE_MLS_REQUIRED_PILOT === "true" && env.E2EE_NATIVE_MLS_DEVICE_PILOT === "true" &&
      env.E2EE_NATIVE_MLS_DM_PILOT === "true" && env.E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true" && env.E2EE_NATIVE_MLS_GROUP_PILOT === "true" &&
      env.E2EE_MATRIX_BOUND_ENABLED !== "true" && (!env.VERCEL_TARGET_ENV || env.VERCEL_TARGET_ENV === "preview") &&
      /^[0-9a-f]{32}$/.test(preview.databaseId) && preview.databaseId === env.E2EE_NATIVE_MLS_PREVIEW_DB_ID &&
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/.test(env.VERCEL_URL ?? "") && preview.origin === `https://${env.VERCEL_URL}` &&
      (await db.$queryRaw<{allowed:boolean}[]>`
        SELECT true AS allowed FROM public.native_mls_preview_isolation
        WHERE id=${preview.databaseId} AND "webOrigin"=${preview.origin}
          AND current_database() = 'incommon_e2ee_preview_' || id AND current_user = 'incommon_e2ee_preview_' || id
          AND EXISTS (SELECT 1 FROM public.native_mls_existing_policy WHERE id='private-human-v1' AND state='disabled')
          AND EXISTS (SELECT 1 FROM public.native_mls_v3_capacity_policy WHERE id='wide16' AND NOT enabled)
        FOR SHARE
      `)[0]?.allowed === true;
    if (!local && !isolatedPreview) {
      throw new TRPCError({ code: "PRECONDITION_FAILED" });
    }
    return { transport: "native-required", data: { plaintextWritesClosed: true, nativeMlsRequired: { create: {} } } };
  }
  if (explicitlyRequireNative) throw new TRPCError({ code: "PRECONDITION_FAILED" });
  if (process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED === "true") {
    return { transport: "matrix", data: { plaintextWritesClosed: true, secureConversation: { create: {} } } };
  }
  return { transport: "legacy", data: {} };
}

/** Actual database-wide freeze, independent of server/client feature flags
 * and independent of eventual physical marker conversion. The SQL predicate
 * is shared with the writer fences; a missing result fails closed. */
export async function effectivePlaintextClosed(
  db: Pick<Database, "$queryRaw"> & Partial<Pick<Database, "nativeMlsExistingPolicy">>,
  conversationId: string,
  physicalFence = false,
): Promise<boolean> {
  if (physicalFence) return true;
  // Only old in-process unit test fakes omit the generated delegate.
  if (typeof db.nativeMlsExistingPolicy?.findUnique !== "function") return false;
  const [row] = await db.$queryRaw<{ closed: boolean }[]>`
    SELECT incommon_effective_plaintext_closed(${conversationId}) AS closed
  `;
  return row?.closed !== false;
}

export type NativeExistingPhase = "migrating" | "converted" | null;
export async function nativeExistingPhase(
  db: Pick<Database, "$queryRaw"> & Partial<Pick<Database, "nativeMlsExistingPolicy">>,
  conversationId: string,
): Promise<NativeExistingPhase> {
  if (typeof db.nativeMlsExistingPolicy?.findUnique !== "function") return null;
  const [row] = await db.$queryRaw<{ phase: NativeExistingPhase }[]>`
    SELECT CASE
      WHEN EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=${conversationId}) THEN 'converted'
      WHEN incommon_native_existing_frozen(${conversationId}) THEN 'migrating'
      ELSE NULL END AS phase
  `;
  return row?.phase ?? null;
}

/** A write requirement is a UI hint, not an encrypted transport or authority
 * to view history. Physical SQL fences protect older or disconnected clients.
 * Only legacy in-process test doubles omit the existing policy delegate. */
export async function requiredPrivateSendingIds(
  db: Pick<Database, "$queryRaw"> & Partial<Pick<Database, "nativeMlsExistingPolicy">>,
  conversationIds: string[],
): Promise<Set<string>> {
  if (!conversationIds.length || typeof db.nativeMlsExistingPolicy?.findUnique !== "function") return new Set();
  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM public.conversation WHERE id=ANY(${conversationIds}::text[]) AND public.incommon_private_sending_required(id)
  `;
  return new Set(ids.map(row => row.id));
}
