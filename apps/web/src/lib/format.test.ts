import { afterEach, describe, expect, it, vi } from "vitest";

import { formatRelativeTime } from "./format";

const NOW = new Date("2026-12-14T21:00:00.000Z").getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

describe("formatRelativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("never rounds up to the next unit (no '60 minutes ago')", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(formatRelativeTime(ago(59.6 * minute), "en")).toContain("59");
    expect(formatRelativeTime(ago(59.6 * minute), "en")).not.toContain("60");
    expect(formatRelativeTime(ago(23.6 * hour), "en")).toContain("23");
    expect(formatRelativeTime(ago(23.6 * hour), "en")).not.toContain("24");
    expect(formatRelativeTime(ago(6.6 * day), "en")).toContain("6");
  });

  it("does not age timestamps early", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(formatRelativeTime(ago(1.9 * minute), "en")).toContain("1 minute");
    expect(formatRelativeTime(ago(30_000), "en")).toBe("just now");
  });

  it("handles future timestamps and invalid input", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(formatRelativeTime(new Date(NOW + 59.6 * minute).toISOString(), "en")).toContain("59");
    expect(formatRelativeTime("not-a-date", "en")).toBe("");
  });
});
