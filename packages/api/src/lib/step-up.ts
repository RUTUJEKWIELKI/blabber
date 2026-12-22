import { createHash } from "node:crypto";

import { TRPCError } from "@trpc/server";

import { CircuitBreaker, withTimeout } from "./resilience";
import { getSharedRedisClient, type RedisEvalClient } from "./rate-limit";

/**
 * Step-up authentication (security audit 2026-12-22, item 5).
 *
 * Sensitive actions — data export, account deactivation/deletion, bot
 * token issuance and destructive staff actions — must not ride on a
 * long-lived session cookie alone. One mechanism covers every caller:
 *
 * 1. A session created within STEP_UP_FRESH_MS counts as confirmed.
 *    Every sign-in path produces one (password, TOTP challenge,
 *    passkey, OAuth), so OAuth-only accounts confirm by signing in
 *    again with their provider or passkey — no password required.
 * 2. Otherwise the user re-proves identity through account.stepUp
 *    (password, TOTP or a backup code, verified by Better Auth) and
 *    receives a grant bound to this session for STEP_UP_GRANT_MS.
 *
 * Grants live in Redis when REDIS_URL is set (one store for every
 * instance) and in per-instance memory otherwise, mirroring the rate
 * limiters: while Redis is down a grant may be invisible to another
 * instance, which fails closed — the user simply confirms again.
 * Keys are hashed, so session ids never sit in the keyspace raw.
 *
 * The stable English messages below are part of the client contract:
 * the web UI maps them to localized copy (API_MESSAGE_KEYS) and the
 * tRPC link intercepts STEP_UP_REQUIRED_MESSAGE to open the
 * confirmation dialog and retry once.
 */

export const STEP_UP_REQUIRED_MESSAGE = "Step-up authentication required";
export const STAFF_2FA_REQUIRED_MESSAGE =
  "Two-factor authentication required for staff actions";
export const STEP_UP_INVALID_MESSAGE = "That confirmation did not match";

/** How long a fresh sign-in counts as confirmed identity. */
export const STEP_UP_FRESH_MS = 10 * 60_000;
/** How long one explicit confirmation (password/TOTP) stays valid. */
export const STEP_UP_GRANT_MS = 5 * 60_000;

export type StepUpMethod = "password" | "totp" | "backupCode";

/**
 * Proof verifier injected by the HTTP layer (apps/server), which owns
 * the Better Auth instance and the request headers. Absent for
 * in-process callers: they can still pass on a fresh session, but
 * cannot mint a grant.
 */
export type StepUpVerifier = {
  verify: (method: StepUpMethod, secret: string) => Promise<boolean>;
};

export type StepUpSession = {
  user: { id: string };
  session?: { id?: string | null; createdAt?: Date | string | null } | null;
};

/** True when the session itself is a recent sign-in. */
export function isFreshSession(
  session: StepUpSession | null | undefined,
  now: number = Date.now(),
): boolean {
  const createdAt = session?.session?.createdAt;
  if (!createdAt) return false;
  const at = new Date(createdAt).getTime();
  return Number.isFinite(at) && at <= now && now - at <= STEP_UP_FRESH_MS;
}

/** When the fresh-session window ends, or null when already stale. */
export function freshUntil(
  session: StepUpSession | null | undefined,
  now: number = Date.now(),
): Date | null {
  return isFreshSession(session, now)
    ? new Date(new Date(session!.session!.createdAt!).getTime() + STEP_UP_FRESH_MS)
    : null;
}

/* ------------------------------------------------------------------ */
/* Grant store (Redis or memory, fail-closed)                          */
/* ------------------------------------------------------------------ */

export type StepUpGrantStore = {
  grant: (sessionId: string, userId: string) => Promise<Date>;
  /** Grant expiry when a live grant exists for this session+user. */
  check: (sessionId: string, userId: string) => Promise<Date | null>;
  revoke: (sessionId: string, userId: string) => Promise<void>;
};

const SET_GRANT_SCRIPT = `
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return 1
`;
const GET_GRANT_SCRIPT = `
local value = redis.call('GET', KEYS[1])
if not value then return nil end
return {value, redis.call('PTTL', KEYS[1])}
`;

export function stepUpRedisKey(sessionId: string, userId: string): string {
  const digest = createHash("sha256")
    .update(`${sessionId}\0${userId}`)
    .digest("hex")
    .slice(0, 32);
  return `stepup:${digest}`;
}

export function createStepUpGrantStore(options: {
  /** Injectable client for tests; `null` forces memory, undefined = env. */
  redis?: RedisEvalClient | null;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  now?: () => number;
  grantMs?: number;
  breaker?: CircuitBreaker;
} = {}): StepUpGrantStore {
  const now = options.now ?? Date.now;
  const grantMs = options.grantMs ?? STEP_UP_GRANT_MS;
  const timeoutMs = options.timeoutMs ?? 250;
  const breaker =
    options.breaker ??
    new CircuitBreaker("redis-step-up", {
      failureThreshold: 3,
      resetMs: 30_000,
      now,
    });
  const memory = new Map<string, number>();

  const memoryCheck = (key: string): Date | null => {
    const expiresAt = memory.get(key);
    if (!expiresAt || expiresAt <= now()) {
      memory.delete(key);
      return null;
    }
    return new Date(expiresAt);
  };

  async function viaRedis<T>(
    run: (client: RedisEvalClient) => Promise<T>,
    fallback: () => T,
  ): Promise<T> {
    const client =
      options.redis === undefined ? getSharedRedisClient(options.env) : options.redis;
    if (!client) return fallback();
    try {
      return await breaker.run(() =>
        withTimeout(run(client), timeoutMs, "redis step-up"),
      );
    } catch {
      // Redis down/slow: the per-instance memory copy still serves
      // grants minted on this instance; anything else fails closed.
      return fallback();
    }
  }

  return {
    async grant(sessionId, userId) {
      const key = stepUpRedisKey(sessionId, userId);
      const expiresAt = now() + grantMs;
      // Always keep the memory copy: it is the fallback while Redis is
      // down and makes same-instance checks exact.
      memory.set(key, expiresAt);
      if (memory.size > 10_000) {
        for (const [k, at] of memory) if (at <= now()) memory.delete(k);
      }
      await viaRedis(
        (client) => client.eval(SET_GRANT_SCRIPT, 1, key, String(expiresAt), grantMs),
        () => undefined,
      );
      return new Date(expiresAt);
    },
    async check(sessionId, userId) {
      const key = stepUpRedisKey(sessionId, userId);
      const local = memoryCheck(key);
      if (local) return local;
      return viaRedis(
        async (client) => {
          const raw = await client.eval(GET_GRANT_SCRIPT, 1, key);
          if (!Array.isArray(raw)) return null;
          const expiresAt = Number(raw[0]);
          if (!Number.isFinite(expiresAt) || expiresAt <= now()) return null;
          return new Date(expiresAt);
        },
        () => null,
      );
    },
    async revoke(sessionId, userId) {
      const key = stepUpRedisKey(sessionId, userId);
      memory.delete(key);
      await viaRedis(
        (client) => client.eval("return redis.call('DEL', KEYS[1])", 1, key),
        () => undefined,
      );
    },
  };
}

let sharedStore: StepUpGrantStore | null = null;

/** Process-wide grant store (Redis when configured). */
export function stepUpGrants(): StepUpGrantStore {
  sharedStore ??= createStepUpGrantStore();
  return sharedStore;
}

/* ------------------------------------------------------------------ */
/* Enforcement                                                         */
/* ------------------------------------------------------------------ */

export type StepUpState = {
  confirmed: boolean;
  /** End of the current confirmation window, when confirmed. */
  until: Date | null;
  via: "fresh-session" | "grant" | null;
};

export async function stepUpState(
  session: StepUpSession | null | undefined,
  deps: { store?: StepUpGrantStore; now?: number } = {},
): Promise<StepUpState> {
  const now = deps.now ?? Date.now();
  const fresh = freshUntil(session, now);
  if (fresh) return { confirmed: true, until: fresh, via: "fresh-session" };
  const sessionId = session?.session?.id;
  if (sessionId && session?.user?.id) {
    const grant = await (deps.store ?? stepUpGrants()).check(sessionId, session.user.id);
    if (grant && grant.getTime() > now) {
      return { confirmed: true, until: grant, via: "grant" };
    }
  }
  return { confirmed: false, until: null, via: null };
}

/**
 * Gate for sensitive procedures. Throws FORBIDDEN with
 * STEP_UP_REQUIRED_MESSAGE so clients can open the confirmation
 * dialog and retry; every other outcome is a plain pass.
 */
export async function assertStepUp(
  session: StepUpSession | null | undefined,
  deps: { store?: StepUpGrantStore; now?: number } = {},
): Promise<void> {
  const state = await stepUpState(session, deps);
  if (!state.confirmed) {
    throw new TRPCError({ code: "FORBIDDEN", message: STEP_UP_REQUIRED_MESSAGE });
  }
}

/* ------------------------------------------------------------------ */
/* Available confirmation methods + staff 2FA gate                     */
/* ------------------------------------------------------------------ */

export type StepUpMethods = {
  password: boolean;
  totp: boolean;
  passkey: boolean;
  /** Linked OAuth provider ids (google/github/apple), for re-sign-in. */
  oauthProviders: string[];
};

type MethodsDb = {
  user: { findUnique: (args: any) => Promise<any> };
  account: { findMany: (args: any) => Promise<any[]> };
  passkey: { count: (args: any) => Promise<number> };
};

/**
 * Which proofs this account can actually present. Read from the DB,
 * never from session claims: password = a credential account with a
 * hash, TOTP = the twoFactor flag, passkey = a registered credential,
 * OAuth = linked provider accounts. Missing tables (pre-migration)
 * degrade to "method unavailable" instead of failing the dialog.
 */
export async function stepUpMethods(db: MethodsDb, userId: string): Promise<StepUpMethods> {
  const [user, accounts, passkeys] = await Promise.all([
    db.user
      .findUnique({ where: { id: userId }, select: { twoFactorEnabled: true } })
      .catch(() => null),
    db.account
      .findMany({
        where: { userId },
        select: { providerId: true, password: true },
      })
      .catch(() => []),
    hasPasskey(db, userId).then((has) => (has ? 1 : 0)),
  ]);
  return {
    password: accounts.some(
      (row) => row.providerId === "credential" && Boolean(row.password),
    ),
    totp: Boolean(user?.twoFactorEnabled),
    passkey: passkeys > 0,
    oauthProviders: [
      ...new Set(
        accounts
          .map((row) => row.providerId)
          .filter((provider) => provider && provider !== "credential"),
      ),
    ],
  };
}

/** Registered passkey exists; missing table/model degrades to false. */
export async function hasPasskey(
  db: { passkey?: { count: (args: any) => Promise<number> } },
  userId: string,
): Promise<boolean> {
  try {
    return (await db.passkey?.count({ where: { userId } }))! > 0;
  } catch {
    return false;
  }
}

/** Staff accounts must carry a second factor: TOTP or a passkey. */
export function hasSecondFactor(methods: Pick<StepUpMethods, "totp" | "passkey">): boolean {
  return methods.totp || methods.passkey;
}

/**
 * Gate for staff (moderator/admin) actions. Enabling 2FA/passkey goes
 * through Better Auth endpoints and account settings, never through a
 * gated procedure, so a first admin without 2FA can always enrol —
 * they just cannot use staff powers until they do.
 */
export async function assertStaffTwoFactor(
  db: MethodsDb,
  userId: string,
  known?: Pick<StepUpMethods, "totp" | "passkey">,
): Promise<void> {
  const methods = known ?? (await stepUpMethods(db, userId));
  if (!hasSecondFactor(methods)) {
    throw new TRPCError({ code: "FORBIDDEN", message: STAFF_2FA_REQUIRED_MESSAGE });
  }
}
