/**
 * React Query retry policy for tRPC queries.
 *
 * The default (3 retries with backoff) also retries deterministic 4xx
 * answers — NOT_FOUND, FORBIDDEN, BAD_REQUEST, a suspended account —
 * tripling requests and delaying the error UI by seconds for an answer
 * that cannot change. Those fail immediately; only transient failures
 * (network errors, 5xx) retry, twice.
 */

const NON_RETRYABLE_CODES = new Set([
  "BAD_REQUEST",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "METHOD_NOT_SUPPORTED",
  "CONFLICT",
  "PRECONDITION_FAILED",
  "PAYLOAD_TOO_LARGE",
  "UNPROCESSABLE_CONTENT",
  "TOO_MANY_REQUESTS",
  "CLIENT_CLOSED_REQUEST",
]);

/** tRPC error code from either the client error or its wire shape. */
export function trpcErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as {
    data?: { code?: unknown };
    shape?: { data?: { code?: unknown } };
  };
  const code = candidate.data?.code ?? candidate.shape?.data?.code;
  return typeof code === "string" ? code : null;
}

/** React Query `retry` predicate: (failureCount, error) => boolean. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  const code = trpcErrorCode(error);
  if (code && NON_RETRYABLE_CODES.has(code)) return false;
  return failureCount < 2;
}
