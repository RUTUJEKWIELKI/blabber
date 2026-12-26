import type { Database } from "@blabber/db";
import type { NativePreviewBirthCapability } from "@blabber/api/context";

// A server-issued process capability, independent of browser build flags and
// request headers. No runtime creates the database marker or mutates a policy.
const verified = new WeakSet<object>();
const invalid = () => new Error("NATIVE_MLS_PREVIEW_ISOLATION_REQUIRED");
const previewHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/;
const identifier = /^[0-9a-f]{32}$/;
const placeholderOrigin = "https://preview.invalid";
const placeholderAuthSecret = "preview-only-use-separate-auth-secret";
const forbiddenModes = ["E2EE_NATIVE_MLS_PRODUCTION_PILOT", "E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT", "E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT", "E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT", "E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT", "E2EE_NATIVE_MLS_MEDIA_PILOT", "E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT",
  "E2EE_NATIVE_MLS_CUTOVER_PILOT", "E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT", "E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT",
  "E2EE_MATRIX_BOUND_ENABLED", "E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED", "INCOMMON_IDENTITY_ENABLED", "BOT_OAUTH_ENABLED"];
// Initial preview is text-only with synthetic accounts. Never inherit live
// storage, shared Redis/realtime, email, OAuth, call or push integrations.
const external = /^(REDIS_URL$|DATABASE_URL_|POSTGRES_|NEON_REALTIME_|NEON_AUTH_|UPSTASH_|S3_|AWS_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN|ENDPOINT_URL_S3)$|SMTP_|RESEND_|VAPID_|LIVEKIT_|TURN_|GOOGLE_CLIENT_|GITHUB_CLIENT_|APPLE_CLIENT_|PASSKEY_RP_|BOT_TOKEN_EXPOSURE_RELAY_SECRET$|E2EE_MATRIX_(?!BOUND_ENABLED$|CONVERSATION_CUTOVER_ENABLED$))/;

type PreviewScope = Readonly<{ origin: string; databaseId: string; databaseName: string }>;
export type NativeMlsPreviewAdmission = PreviewScope;
export type NativeMlsPreviewConfiguration = PreviewScope & Readonly<{ authSecret: string; databaseUrl: string }>;

/** Production never mounts the preview branch, even if somebody sets every
 * opt-in there. A malformed explicit preview opt-in fails startup, rather
 * than silently booting a synthetic app against inherited production DB. */
export function nativeMlsPreviewConfiguration(env: NodeJS.ProcessEnv): NativeMlsPreviewConfiguration | undefined {
  if (env.E2EE_NATIVE_MLS_PREVIEW_PILOT !== "true" || env.VERCEL_ENV === "production") return;
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" || env.NODE_ENV !== "production" ||
    !previewHost.test(env.VERCEL_URL ?? "") || (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== "preview")) throw invalid();
  const origin = `https://${env.VERCEL_URL}`;
  if (env.E2EE_NATIVE_MLS_WEB_ORIGIN && env.E2EE_NATIVE_MLS_WEB_ORIGIN !== origin) throw invalid();
  for (const key of ["BETTER_AUTH_URL", "CORS_ORIGIN", "POLAR_SUCCESS_URL"]) {
    if (env[key] !== origin && env[key] !== placeholderOrigin) throw invalid();
  }
  if (env.BETTER_AUTH_SECRET !== placeholderAuthSecret || !/^[0-9a-f]{64}$/.test(env.E2EE_NATIVE_MLS_PREVIEW_AUTH_SECRET ?? "") ||
    env.POLAR_ACCESS_TOKEN !== "preview-no-polar" || env.WORKER_DISABLED !== "true" || env.DATABASE_URL_UNPOOLED ||
    forbiddenModes.some(key => env[key] && env[key] !== "false") || Object.keys(env).some(key => external.test(key) && !!env[key])) throw invalid();
  const databaseId = env.E2EE_NATIVE_MLS_PREVIEW_DB_ID ?? "";
  if (!identifier.test(databaseId)) throw invalid();
  // Require a uniquely named database AND uniquely named database role. Do
  // not accept an ordinary branch/database name or an inherited owner login.
  const databaseName = `incommon_e2ee_preview_${databaseId}`;
  const databaseUrl = env.DATABASE_URL ?? "";
  let url: URL;
  try { url = new URL(databaseUrl); } catch { throw invalid(); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.password || url.hash ||
    url.pathname !== `/${databaseName}` || url.username !== databaseName ||
    !["require", "verify-full"].includes(url.searchParams.get("sslmode") ?? "")) throw invalid();
  for (const [key, value] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1 ||
      !((key === "sslmode" && ["require", "verify-full"].includes(value)) ||
        (key === "channel_binding" && value === "require") || (key === "schema" && value === "public"))) throw invalid();
  }
  return Object.freeze({ origin, databaseId, databaseName, databaseUrl, authSecret: env.E2EE_NATIVE_MLS_PREVIEW_AUTH_SECRET! });
}

/** Read actual current_database/current_user plus the immutable fresh-fixture
 * marker installed by the operator. A URL string alone is not DB isolation.
 * Do this before auth, jobs, session queries, or ingress initialization. */
export async function verifyNativeMlsPreviewAdmission(config: NativeMlsPreviewConfiguration,
  db: Pick<Database, "$queryRaw">): Promise<NativeMlsPreviewAdmission> {
  try {
    const rows = await db.$queryRaw<{ databaseName: string; databaseRole: string; webOrigin: string }[]>`
      SELECT current_database()::text AS "databaseName", current_user::text AS "databaseRole", "webOrigin"
      FROM public.native_mls_preview_isolation WHERE id=${config.databaseId}
      AND EXISTS (SELECT 1 FROM public.native_mls_existing_policy WHERE id='private-human-v1' AND state='disabled')
      AND EXISTS (SELECT 1 FROM public.native_mls_v3_capacity_policy WHERE id='wide16' AND NOT enabled)
      AND NOT EXISTS (SELECT 1 FROM public.native_mls_cutover)
      AND NOT EXISTS (SELECT 1 FROM public.secure_conversation)`;
    if (rows.length === 1 && rows[0]!.databaseName === config.databaseName && rows[0]!.databaseRole === config.databaseName && rows[0]!.webOrigin === config.origin) {
      const admission = Object.freeze({ origin: config.origin, databaseId: config.databaseId, databaseName: config.databaseName });
      verified.add(admission);
      return admission;
    }
  } catch { /* Do not log the URL, credentials, database rows, or provider errors. */ }
  throw invalid();
}

export function verifiedPreviewOrigin(env: NodeJS.ProcessEnv, proof?: NativeMlsPreviewAdmission): string | undefined {
  if (!proof || !verified.has(proof)) return;
  try {
    const cfg = nativeMlsPreviewConfiguration(env);
    if (cfg?.origin === proof.origin && cfg.databaseId === proof.databaseId && cfg.databaseName === proof.databaseName) return proof.origin;
  } catch { /* Changed/invalid metadata never extends a candidate. */ }
}

/** Request admission for tRPC ordinary-DM/group birth, not proof of an
 * account or roster. The API independently checks the live marker in its
 * write transaction. Exact origin and authenticated POST remain mandatory. */
export function nativeMlsPreviewBirthCapability(env:NodeJS.ProcessEnv, proof:NativeMlsPreviewAdmission|undefined,
  req:{ authenticated:boolean; method:string; origin:unknown; requiredEnabled:boolean }):NativePreviewBirthCapability|undefined {
  const origin=verifiedPreviewOrigin(env,proof);
  if(origin&&proof&&req.authenticated&&req.method==="POST"&&req.origin===origin&&req.requiredEnabled) {
    return Object.freeze({origin,databaseId:proof.databaseId});
  }
}
