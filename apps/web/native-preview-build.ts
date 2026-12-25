import { exactNativePreviewOrigin } from "./src/lib/e2ee/native-preview-origin";

type Environment = Record<string, string | undefined>;
export const nativePreviewDeploymentOrigin = (env: Environment) => exactNativePreviewOrigin("https://" + (env.VERCEL_URL ?? ""));
const flag = (env: Environment, name: string) => env[name] === "true";
const prefix = "VITE_E2EE_NATIVE_MLS_";
const forbiddenPreview = [
  prefix+"HISTORY_ARCHIVE_PILOT", prefix+"MEDIA_PILOT", prefix+"GROUP_MEDIA_PILOT",
  prefix+"CUTOVER_PILOT", prefix+"EXISTING_POLICY_PILOT", prefix+"V3_CAPACITY_16_PILOT",
  "VITE_E2EE_EXPERIMENTAL", "VITE_E2EE_ACCOUNT_ENABLED", "VITE_E2EE_CONVERSATION_CUTOVER_ENABLED",
] as const;

/** Explicit controlled preview only; never let a production or unknown
 * hosted environment ship a native pilot, even when NODE_ENV is overridden. */
export function nativeBuildGate(env: Environment, isProductionBuild: boolean): "off" | "local" | "preview" {
  const pilot = flag(env,prefix+"DM_PILOT");
  const preview = flag(env,prefix+"PREVIEW_PILOT");
  const hosted = env.VERCEL === "1" || !!env.VERCEL_ENV || !!env.VERCEL_URL;
  if (!preview && env[prefix+"PREVIEW_ORIGIN"]) throw Error("Preview origin configured without native preview pilot");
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
      forbiddenPreview.some(name=>env[name] && env[name] !== "false") || !!env.VITE_E2EE_MATRIX_HOMESERVER || !!env.VITE_WEB_VITALS_ENDPOINT) {
    throw Error("Native MLS preview supports only the isolated V3 text candidate");
  }
  return "preview";
}

/** Existing stale ordinary documents may still request /sw.js. A native
 * preview build must serve an inert replacement, not reinstall the old
 * app-shell worker. It never claims clients or unregisters existing workers. */
export const INERT_NATIVE_PREVIEW_WORKER = "/* Native MLS isolated preview: intentionally inert service worker. */\n";
