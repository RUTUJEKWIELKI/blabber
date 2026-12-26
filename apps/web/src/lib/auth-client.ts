import { incommonIdentityLoginClient } from "./identity-login-client";
import { passkeyClient } from "@better-auth/passkey/client";
import { inferAdditionalFields, multiSessionClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { queryClient } from "../utils/trpc";
import { setCachedViewer } from "./viewer-cache";
import { getServerOrigin } from "./server-url";
import { createSessionCache } from "./session-cache";

export const authClient = createAuthClient({
  baseURL: new URL("/api/auth", getServerOrigin() || "http://localhost:3000").toString(),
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
    incommonIdentityLoginClient(),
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
let sessionRevision = 0;
export function invalidateSessionCache() {
  sessionRevision++;
  sessionCache.invalidate();
}

// Sign-out, deactivation and explicit session switches must evict the
// old account before routing, not after an asynchronous auth signal.
export function leaveViewerSession() {
  invalidateSessionCache();
  setCachedViewer(queryClient, null);
}

export async function getSessionCached(options?: { force?: boolean }) {
  // A forced check is an authoritative boundary, just like an auth signal.
  // Concurrent navigation must join its flight instead of reading the former
  // fresh value, and older waiters must not rebind the previous viewer.
  if (options?.force) invalidateSessionCache();
  for (;;) {
    const revision = sessionRevision;
    const session = await sessionCache.get(options);
    if (revision !== sessionRevision) {
      options = undefined;
      continue;
    }
    if (!session.error) setCachedViewer(queryClient, session.data?.user.id ?? null);
    return session;
  }
}

try {
  // Sign-in/out, update-user, revoke, password/email change, … all
  // toggle $sessionSignal on success: drop the cached session so the
  // next read cannot serve the previous account/state.
  authClient.$store.listen("$sessionSignal", invalidateSessionCache);
  // The useSession atom (mounted once via Beta7Chrome) already
  // fetches on first mount and on cross-tab session broadcasts;
  // mirror its result into the cache instead of fetching twice.
  authClient.$store.atoms.session?.subscribe(
    (state) => {
      if (!state || state.isPending || state.isRefetching || state.error) return;
      invalidateSessionCache();
      sessionCache.seed(state.data);
      setCachedViewer(queryClient, state.data?.user.id ?? null);
    },
  );
} catch {
  // Cache still works without the wiring; it just relies on its TTL.
}
