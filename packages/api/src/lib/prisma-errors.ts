/**
 * Prisma error-code predicates for race-safe mutations.
 *
 * Toggle-style endpoints (like/bookmark/repost/follow) read the current
 * state and then create or delete a join row. Two concurrent requests
 * (double-click, two tabs, a retried mutation) can both observe "absent"
 * and both create: the loser hits the unique constraint (P2002). That is
 * not a server error — the desired end state already holds — so callers
 * treat P2002 as "already on" instead of surfacing a 500. Symmetrically,
 * deleting a row another request already removed raises P2025; callers
 * that need the transition outcome should prefer deleteMany (count 0)
 * and use this predicate only where delete() is unavoidable.
 */

function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/** Unique-constraint violation: a concurrent create won the race. */
export function isUniqueViolation(error: unknown): boolean {
  return errorCode(error) === "P2002";
}

/** Record-not-found on update/delete: a concurrent delete won the race. */
export function isRecordNotFound(error: unknown): boolean {
  return errorCode(error) === "P2025";
}
