import { ENV } from "../env";

/**
 * Resolve the API server origin without a trailing slash.
 *
 * Priority:
 * 1. `process.env.SERVER_URL` during SSR/tests when `window` is absent.
 * 2. `ENV.VITE_SERVER_URL` when explicitly configured (e.g. split-origin local dev).
 * 3. `window.location.origin` in the browser (same-origin Vercel Services deployment).
 */
export function getServerOrigin(): string {
  const processEnv = typeof process === "undefined" ? undefined : process.env;
  if (typeof window === "undefined" && processEnv?.SERVER_URL) {
    return processEnv.SERVER_URL.replace(/\/+$/, "");
  }

  const configured = (ENV.VITE_SERVER_URL ?? "").replace(/\/+$/, "");
  if (
    configured === "https://incommon.rocks" &&
    typeof window !== "undefined" &&
    window.location.origin === "https://www.incommon.rocks"
  ) {
    return window.location.origin;
  }
  if (configured) return configured;

  if (typeof window !== "undefined") {
    return window.location.origin;
  }

  return "";
}
