import { exactNativePreviewOrigin, exactNativeProductionOrigin } from "./src/lib/e2ee/native-preview-origin";

type Environment = Record<string, string | undefined>;
export const nativePreviewDeploymentOrigin = (env: Environment) => exactNativePreviewOrigin("https://" + (env.VERCEL_URL ?? ""));
const flag = (env: Environment, name: string) => env[name] === "true";
const prefix = "VITE_E2EE_NATIVE_MLS_";
const forbiddenHosted = [
  prefix+"HISTORY_ARCHIVE_PILOT", prefix+"MEDIA_PILOT", prefix+"GROUP_MEDIA_PILOT",
  prefix+"CUTOVER_PILOT", prefix+"EXISTING_POLICY_PILOT", prefix+"V3_CAPACITY_16_PILOT",
  "VITE_E2EE_EXPERIMENTAL", "VITE_E2EE_ACCOUNT_ENABLED", "VITE_E2EE_CONVERSATION_CUTOVER_ENABLED",
] as const;

export type NativeBuildAudience = "off" | "local" | "preview" | "production" | "production-dm";

/** An explicit hosted audience is required, even when NODE_ENV is overridden.
 * Production is a separate, limited V3 text pilot, not a cutover mode. */
export function nativeBuildGate(env: Environment, isProductionBuild: boolean): NativeBuildAudience {
  const pilot = flag(env,prefix+"DM_PILOT");
  const preview = flag(env,prefix+"PREVIEW_PILOT");
  const production = flag(env,prefix+"PRODUCTION_PILOT");
  const productionDm = flag(env,prefix+"PRODUCTION_DM_PILOT");
  // An ordinary hosted group is not a local group, a preview fixture, or the
  // older one-room production cohort. Reject misplaced build flags early.
  const group = env[prefix+"PRODUCTION_GROUP_PILOT"];
  if (group !== undefined && group !== "" && group !== "false" && (group !== "true" || !productionDm))
    throw Error("Native MLS production groups require the ordinary production audience");
  // Production media is an independent capability for the ordinary private
  // V3 audience. The older cohort, preview and local flags cannot enable it.
  const media = env[prefix+"PRODUCTION_MEDIA_PILOT"];
  if (media !== undefined && media !== "" && media !== "false" && (media !== "true" || !productionDm))
    throw Error("Native MLS production media requires the ordinary production audience");
  const hosted = env.VERCEL === "1" || !!env.VERCEL_ENV || !!env.VERCEL_URL || !!env.VERCEL_TARGET_ENV;
  if (Number(preview)+Number(production)+Number(productionDm)>1) throw Error("Native MLS hosted audiences are mutually exclusive");
  if (!production && !productionDm && env[prefix+"PRODUCTION_ORIGIN"]) throw Error("Production origin configured without native production pilot");
  if (!preview && env[prefix+"PREVIEW_ORIGIN"]) throw Error("Preview origin configured without native preview pilot");
  if (production || productionDm) {
    if (!pilot || !isProductionBuild || env.VERCEL !== "1" || env.VERCEL_ENV !== "production" ||
        (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== "production") || !nativePreviewDeploymentOrigin(env)) {
      throw Error("Native MLS production candidate requires explicit Vercel production build metadata");
    }
    const origin = exactNativeProductionOrigin(env[prefix+"PRODUCTION_ORIGIN"]);
    if (!origin || (env.VITE_SERVER_URL && env.VITE_SERVER_URL !== origin) || !!env.VITE_NEON_AUTH_URL) {
      throw Error("Native MLS production requires the explicitly pinned canonical origin");
    }
    if (!flag(env,prefix+"DM_RESTART_PILOT") || !flag(env,prefix+"GROUP_PILOT") ||
        [...forbiddenHosted,prefix+"REQUIRED_PILOT"].some(name=>env[name] && env[name] !== "false") ||
        !!env.VITE_E2EE_MATRIX_HOMESERVER || !!env.VITE_WEB_VITALS_ENDPOINT) {
      throw Error("Native MLS production supports only the limited V3 text candidate");
    }
    return productionDm ? "production-dm" : "production";
  }
  if (!pilot && !preview) return "off";
  if (!preview) {
    if (hosted) throw Error("Native MLS local pilot cannot be built for a hosted deployment");
    return "local";
  }
  if (!pilot || !isProductionBuild || env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" ||
      (env.VERCEL_TARGET_ENV && env.VERCEL_TARGET_ENV !== "preview")) {
    throw Error("Native MLS hosted candidate requires an explicit Vercel preview production build");
  }
  const deployment = nativePreviewDeploymentOrigin(env);
  // A generated deployment URL does not exist until the build starts. The
  // browser pin is derived from trusted Vercel system metadata. An optional
  // declared override can only be an exact matching assertion.
  const asserted = env[prefix+"PREVIEW_ORIGIN"];
  if (!deployment || (asserted && asserted !== deployment) ||
      (env.VITE_SERVER_URL && env.VITE_SERVER_URL !== deployment) || !!env.VITE_NEON_AUTH_URL) {
    throw Error("Native MLS preview requires an exact same-origin deployment URL");
  }
  if (!flag(env,prefix+"DM_RESTART_PILOT") || !flag(env,prefix+"GROUP_PILOT") ||
      forbiddenHosted.some(name=>env[name] && env[name] !== "false") || !!env.VITE_E2EE_MATRIX_HOMESERVER || !!env.VITE_WEB_VITALS_ENDPOINT) {
    throw Error("Native MLS preview supports only the isolated V3 text candidate");
  }
  return "preview";
}

/** Existing stale ordinary documents may still request /sw.js. A native
 * preview build must serve an inert replacement, not reinstall the old
 * app-shell worker. It never claims clients or unregisters existing workers. */
export const INERT_NATIVE_PREVIEW_WORKER = "/* Native MLS isolated preview: intentionally inert service worker. */\n";

export const INERT_NATIVE_PRODUCTION_WORKER = "/* Native MLS limited production pilot: intentionally inert service worker. */\n";
