import type { Session } from "@blabber/auth";
import type { Database } from "@blabber/db";

import type { StepUpVerifier } from "./lib/step-up";

export type Context = {
  session: Session | null;
  db: Database;
  /** Registration capabilities from the server auth instance, never client input. */
  authCapabilities?: Readonly<{ passkeys: boolean }>;
  /** Trusted server-local native transport creation capability. Durable DB
   * policy still controls whether new private conversation births are required. */
  nativePrivateChatRequired?: boolean;
  /** Application gate only. Database eligibility separately caps each room. */
  nativeWide16?: boolean;
  /** Presentation only. Never use to authorize an invitation, acceptance or write. */
  nativeWide16ReadHint?: boolean;
  /**
   * Resolved client IP (lib/client-ip.ts), set by the HTTP layer on
   * every request. Procedure rate limits key on it (and on the user).
   * Absent only for trusted in-process callers (tests, internal jobs),
   * which skip rate limiting; the HTTP server always sets it.
   */
  ip?: string | null;
  /**
   * Step-up proof verifier (lib/step-up.ts), set by the HTTP layer,
   * which owns the Better Auth instance and request headers. Absent
   * for in-process callers: sensitive actions can still pass on a
   * fresh session, but no new grant can be minted.
   */
  stepUp?: StepUpVerifier;
};
