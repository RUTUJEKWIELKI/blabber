import { TRPCError } from "@trpc/server";
import type { Database } from "@blabber/db";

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

export type ChatTransport = "legacy" | "matrix" | "native" | "native-required";

/** Only creation of a new eligible ordinary private conversation consults
 * the policy. Existing threads retain their own immutable transport. The
 * local capability is set by the server, never from a mutation's input. */
export async function privateChatBirth(
  db: Pick<Database, "$queryRaw">,
  nativePrivateChatRequired: boolean | undefined,
  explicitlyRequireNative = false,
): Promise<{ transport: ChatTransport; data:
  | { plaintextWritesClosed: true; nativeMlsRequired: { create: Record<string, never> } }
  | { plaintextWritesClosed: true; secureConversation: { create: Record<string, never> } }
  | Record<string, never> }> {
  if (await nativeCreationPolicyEnabled(db)) {
    if (nativePrivateChatRequired !== true || !["test", "development"].includes(process.env.NODE_ENV ?? "") ||
        ["production", "preview"].includes(process.env.VERCEL_ENV ?? "") ||
        process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED === "true") {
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
