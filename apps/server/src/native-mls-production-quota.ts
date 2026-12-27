import type { SharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { NativeMlsFault } from "./native-mls-dm";

/** A denied distributed decision never falls back to local admission.
 * Distinguish an exhausted quota from an unavailable Redis authority so
 * clients can back off honestly. No identifiers or raw infrastructure errors. */
export async function requireProductionQuota(limiter: SharedRateLimiter, key: string): Promise<void> {
  const decision = await limiter.decide(key);
  if (decision === "allowed") return;
  if (decision === "limited") throw new NativeMlsFault(429,"rate_limited");
  throw new NativeMlsFault(503,"rate_limit_unavailable");
}
