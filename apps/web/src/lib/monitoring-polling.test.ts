import { describe, expect, it } from "vitest";

import {
  MONITORING_MAX_BACKOFF_MS,
  MONITORING_REFETCH_MS,
  monitoringRefetchInterval,
  monitoringRetryDelay,
  monitoringShouldRetry,
} from "./monitoring-polling";

describe("monitoring polling backoff", () => {
  it("does not poll at all when auto-refresh is off, even after errors", () => {
    expect(monitoringRefetchInterval(false, 0, false)).toBe(false);
    expect(monitoringRefetchInterval(false, 5, true)).toBe(false);
  });

  it("refreshes every 30s while healthy", () => {
    expect(monitoringRefetchInterval(true, 0, false)).toBe(MONITORING_REFETCH_MS);
  });

  it("backs off exponentially after errors and caps at 5 minutes", () => {
    expect(monitoringRefetchInterval(true, 1, true)).toBe(60_000);
    expect(monitoringRefetchInterval(true, 2, true)).toBe(120_000);
    expect(monitoringRefetchInterval(true, 3, true)).toBe(240_000);
    expect(monitoringRefetchInterval(true, 4, true)).toBe(MONITORING_MAX_BACKOFF_MS);
    expect(monitoringRefetchInterval(true, 20, true)).toBe(MONITORING_MAX_BACKOFF_MS);
  });

  it("retries twice with 5s/10s spacing, then stops", () => {
    expect(monitoringShouldRetry(0)).toBe(true);
    expect(monitoringShouldRetry(1)).toBe(true);
    expect(monitoringShouldRetry(2)).toBe(false);
    expect(monitoringRetryDelay(0)).toBe(5_000);
    expect(monitoringRetryDelay(1)).toBe(10_000);
  });
});
