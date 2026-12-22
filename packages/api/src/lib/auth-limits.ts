import { rateLimitIpKey } from "./client-ip";
import { createSharedCounter, type SharedCounter } from "./rate-limit";

/**
 * Per-account auth limits (security audit 2026-12-22, item 2), layered
 * on top of Better Auth's per-IP limiter (packages/auth rateLimit
 * config, Redis-backed via createBetterAuthRateLimitStorage).
 *
 * Sign-in failures are counted in a fixed 15-minute window under three
 * keys, checked before the password is verified:
 * - (email, IP) pair: 5 failures block that pair for the rest of the
 *   window. This is the main brute-force brake and it cannot lock the
 *   account owner out from their own address.
 * - email across all IPs: 20 failures block password sign-in for the
 *   rest of the window, bounding a distributed attack. The block is
 *   short and self-healing (never a permanent lockout an attacker
 *   could hold over the victim); passkeys, OAuth, an existing session
 *   and password reset stay available, and a successful sign-in
 *   clears the pair and email counters.
 * - IP across all accounts: 50 failures block the address, bounding
 *   credential stuffing. A success does not clear it, so one valid
 *   login cannot reset a stuffing run from the same address.
 *
 * Password-reset and verification mail are capped per address
 * (3/hour) and per IP (10/hour) so an address cannot be mail-bombed;
 * the route answers with the same generic success either way.
 *
 * There is no captcha yet (no provider keys or UI widget in the repo);
 * these thresholds plus the per-IP Better Auth rules are the interim
 * control, captcha step-up after the pair threshold is the follow-up.
 * Counters live in Redis when REDIS_URL is set (shared across
 * instances) and degrade to per-instance memory while Redis is down.
 */

export const AUTH_LIMITS = {
  signInWindowMs: 15 * 60_000,
  signInPairMaxFailures: 5,
  signInEmailMaxFailures: 20,
  signInIpMaxFailures: 50,
  mailWindowMs: 60 * 60_000,
  mailPerEmailMax: 3,
  mailPerIpMax: 10,
} as const;

export type SignInCheck =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export type AuthGuard = {
  checkSignIn: (email: string, ip: string) => Promise<SignInCheck>;
  recordSignIn: (email: string, ip: string, success: boolean) => Promise<void>;
  allowPasswordResetMail: (email: string, ip: string) => Promise<boolean>;
  allowVerificationMail: (email: string, ip: string) => Promise<boolean>;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createAuthGuard(options: {
  counter?: SharedCounter;
  /** Disabled guard allows everything (dev/test default at the wiring site). */
  enabled?: boolean;
} = {}): AuthGuard {
  const counter = options.counter ?? createSharedCounter({ name: "auth-guard" });
  const enabled = options.enabled ?? true;

  const pairKey = (email: string, ip: string) =>
    `signin-pair:${normalizeEmail(email)}|${rateLimitIpKey(ip)}`;
  const emailKey = (email: string) => `signin-email:${normalizeEmail(email)}`;
  const ipKey = (ip: string) => `signin-ip:${rateLimitIpKey(ip)}`;

  async function allowMail(kind: string, email: string, ip: string): Promise<boolean> {
    if (!enabled) return true;
    const [perEmail, perIp] = await Promise.all([
      counter.increment(`${kind}-email:${normalizeEmail(email)}`, AUTH_LIMITS.mailWindowMs),
      counter.increment(`${kind}-ip:${rateLimitIpKey(ip)}`, AUTH_LIMITS.mailWindowMs),
    ]);
    return perEmail.count <= AUTH_LIMITS.mailPerEmailMax &&
      perIp.count <= AUTH_LIMITS.mailPerIpMax;
  }

  return {
    async checkSignIn(email, ip) {
      if (!enabled) return { allowed: true };
      const [pair, perEmail, perIp] = await Promise.all([
        counter.get(pairKey(email, ip)),
        counter.get(emailKey(email)),
        counter.get(ipKey(ip)),
      ]);
      const blocked = [
        [pair, AUTH_LIMITS.signInPairMaxFailures],
        [perEmail, AUTH_LIMITS.signInEmailMaxFailures],
        [perIp, AUTH_LIMITS.signInIpMaxFailures],
      ] as const;
      for (const [state, max] of blocked) {
        if (state && state.count >= max) {
          return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil(state.ttlMs / 1000)),
          };
        }
      }
      return { allowed: true };
    },
    async recordSignIn(email, ip, success) {
      if (!enabled) return;
      if (success) {
        await Promise.all([
          counter.reset(pairKey(email, ip)),
          counter.reset(emailKey(email)),
        ]);
        return;
      }
      await Promise.all([
        counter.increment(pairKey(email, ip), AUTH_LIMITS.signInWindowMs),
        counter.increment(emailKey(email), AUTH_LIMITS.signInWindowMs),
        counter.increment(ipKey(ip), AUTH_LIMITS.signInWindowMs),
      ]);
    },
    allowPasswordResetMail: (email, ip) => allowMail("reset", email, ip),
    allowVerificationMail: (email, ip) => allowMail("verify", email, ip),
  };
}
