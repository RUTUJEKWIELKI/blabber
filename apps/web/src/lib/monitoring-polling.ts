/**
 * Polling/retry policy for the admin monitoring tab.
 *
 * monitoring.overview used to fail with 503 during maintenance while
 * the tab kept hammering it: React Query's default retry delay
 * (~1s, ~2s) plus a fixed 30s auto-refresh and refetch-on-focus.
 * Now: at most two retries spaced 5s/10s, then it stops; auto-refresh
 * backs off exponentially after errors (60s → 120s → 240s, capped at
 * 5 minutes) and only returns to 30s after a success. Manual refresh
 * always remains available in the UI.
 */

export const MONITORING_REFETCH_MS = 30_000;
export const MONITORING_MAX_BACKOFF_MS = 5 * 60_000;

/** Retries after the first failure; then the query stops on its own. */
export function monitoringShouldRetry(failureCount: number): boolean {
  return failureCount < 2;
}

/** Delay before retry `attemptIndex` (0-based): 5s, then 10s. */
export function monitoringRetryDelay(attemptIndex: number): number {
  return Math.min(5_000 * 2 ** attemptIndex, 30_000);
}

/**
 * Auto-refresh interval. `false` when auto-refresh is off (the
 * default: no polling at all, errors included). After errors the
 * interval doubles per consecutive failure, capped at 5 minutes.
 */
export function monitoringRefetchInterval(
  autoRefresh: boolean,
  failureCount: number,
  hasError: boolean,
): number | false {
  if (!autoRefresh) return false;
  if (!hasError) return MONITORING_REFETCH_MS;
  const exponent = Math.max(1, failureCount);
  return Math.min(MONITORING_REFETCH_MS * 2 ** exponent, MONITORING_MAX_BACKOFF_MS);
}
