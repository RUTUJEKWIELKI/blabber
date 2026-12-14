import { describe, expect, it } from "vitest";

import { shouldRetryQuery, trpcErrorCode } from "./query-retry";

describe("shouldRetryQuery", () => {
  it("never retries deterministic 4xx tRPC errors", () => {
    for (const code of ["NOT_FOUND", "FORBIDDEN", "BAD_REQUEST", "UNAUTHORIZED", "CONFLICT"]) {
      expect(shouldRetryQuery(0, { data: { code } })).toBe(false);
      expect(shouldRetryQuery(0, { shape: { data: { code } } })).toBe(false);
    }
  });

  it("retries transient failures twice, then stops", () => {
    const network = new TypeError("fetch failed");
    expect(shouldRetryQuery(0, network)).toBe(true);
    expect(shouldRetryQuery(1, network)).toBe(true);
    expect(shouldRetryQuery(2, network)).toBe(false);
    expect(shouldRetryQuery(0, { data: { code: "INTERNAL_SERVER_ERROR" } })).toBe(true);
    expect(shouldRetryQuery(2, { data: { code: "INTERNAL_SERVER_ERROR" } })).toBe(false);
  });

  it("trpcErrorCode reads both error shapes and rejects junk", () => {
    expect(trpcErrorCode({ data: { code: "NOT_FOUND" } })).toBe("NOT_FOUND");
    expect(trpcErrorCode({ shape: { data: { code: "FORBIDDEN" } } })).toBe("FORBIDDEN");
    expect(trpcErrorCode(new Error("x"))).toBeNull();
    expect(trpcErrorCode(null)).toBeNull();
    expect(trpcErrorCode("NOT_FOUND")).toBeNull();
  });
});
