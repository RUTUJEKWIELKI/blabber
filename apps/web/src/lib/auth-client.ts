import { passkeyClient } from "@better-auth/passkey/client";
import { inferAdditionalFields, multiSessionClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { ENV } from "../env";
import { createSessionCache } from "./session-cache";

function getServerUrl(url: string) {
  const processEnv = typeof process === "undefined" ? undefined : process.env;
  if (typeof window === "undefined" && processEnv?.SERVER_URL) {
    return processEnv.SERVER_URL.endsWith("/")
      ? processEnv.SERVER_URL.slice(0, -1)
      : processEnv.SERVER_URL;
  }

  return url.endsWith("/") ? url.slice(0, -1) : url;
}

export const authClient = createAuthClient({
  baseURL: new URL("/api/auth", getServerUrl(ENV.VITE_SERVER_URL)).toString(),
  sessionOptions: {
    // No get-session on every window-focus return (alt-tabbing back
    // was a request each time; better-auth's 5 s rate limit does not
    // count mount fetches). Freshness comes from the session cache
    // TTL below, the $sessionSignal on auth mutations, and the
    // cross-tab broadcast on sign-out/update-user.
    refetchOnWindowFocus: false,
  },
  plugins: [
    // Beta 1: passkeys (@better-auth/passkey). twoFactor/multiSession
    // client plugins were missing, so the settings UI calls through
    // `as any` had no actions behind them; register all three.
    passkeyClient(),
    twoFactorClient(),
    multiSessionClient(),
    inferAdditionalFields({
      user: {
        username: { type: "string", required: false },
        dateOfBirth: { type: "date", required: false },
        gender: { type: "string", required: false },
        phoneNumber: { type: "string", required: false },
        country: { type: "string", required: false },
        city: { type: "string", required: false },
        website: { type: "string", required: false },
        bio: { type: "string", required: false },
      },
    }),
  ],
});

/**
 * Shared, deduped session read for imperative callers (route
 * beforeLoad, app shell, settings refresh). Use this instead of
 * `authClient.getSession()` — see lib/session-cache.ts for why.
 * `force: true` is for explicit refreshes after a profile change.
 */
const sessionCache = createSessionCache(() => authClient.getSession());
export const getSessionCached = sessionCache.get;
export const invalidateSessionCache = sessionCache.invalidate;

try {
  // Sign-in/out, update-user, revoke, password/email change, … all
  // toggle $sessionSignal on success: drop the cached session so the
  // next read cannot serve the previous account/state.
  authClient.$store.listen("$sessionSignal", () => sessionCache.invalidate());
  // The useSession atom (mounted once via Beta7Chrome) already
  // fetches on first mount and on cross-tab session broadcasts;
  // mirror its result into the cache instead of fetching twice.
  authClient.$store.atoms.session?.subscribe(
    (state: { data?: unknown; error?: unknown; isPending?: boolean } | undefined) => {
      if (!state || state.isPending) return;
      if (state.data) sessionCache.seed(state.data as never);
      else if (!state.error) sessionCache.seed(null);
    },
  );
} catch {
  // Cache still works without the wiring; it just relies on its TTL.
}
