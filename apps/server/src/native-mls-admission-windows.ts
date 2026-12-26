// These are application admission windows, not MLS key lifetimes. Delayed
// participation never extends operation challenges, sessions, or MLS keys.
export const ASYNC_DM = "async-v1" as const;
export const DAY_MS = 86_400_000;
export const generationWindow = (async: boolean) => async ? 7 * DAY_MS : 30 * 60_000;
export const activationWindow = (longVote: boolean) => longVote ? DAY_MS : 5 * 60_000;

/** The publishing device signs the absolute deadline in the operation. Later
 * publication/claim/retry cannot start a new 24-hour clock for the same key. */
export function packageDeadline(now: Date, generationEnds: Date, signedUntil?: string): Date | null {
  const ms = signedUntil === undefined ? now.getTime() + 10 * 60_000 : Date.parse(signedUntil);
  if (!Number.isFinite(ms) || (signedUntil !== undefined && new Date(ms).toISOString() !== signedUntil) ||
      ms <= now.getTime() || ms > now.getTime() + DAY_MS || generationEnds <= now) return null;
  return new Date(Math.min(ms, generationEnds.getTime()));
}
