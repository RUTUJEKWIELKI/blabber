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

import {
  formatCompactNumber,
  formatDateOnly,
  formatDateTime,
  formatDeviceName,
  formatNumberValue,
  formatPercent,
  normalizeHexColor,
  parseUserAgent,
} from "./format";
import { translate } from "./i18n";

describe("formatRelativeTime boundaries (A26)", () => {
  const at = (msAgo: number) => formatRelativeTime(ago(msAgo), "en", NOW);
  it("59s/60s, 59m/60m, 23h/24h land in the right unit", () => {
    expect(at(59_000)).toBe("just now");
    expect(at(60_000)).toContain("1 minute");
    expect(at(59 * minute)).toContain("59 minutes");
    expect(at(60 * minute)).toContain("1 hour");
    expect(at(23 * hour)).toContain("23 hours");
    expect(at(24 * hour)).toBe("yesterday");
    expect(at(6 * day)).toContain("6 days");
    // Older than a week: absolute date, not "8 days ago".
    expect(at(8 * day)).toContain("2026");
  });
});

describe("pluralization matrix (A26)", () => {
  const counts = [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101];
  it("Polish one/few/many forms with a space after the count", () => {
    expect(counts.map((count) => translate("pl", "count.posts", { count }))).toEqual([
      "0 wpisów", "1 wpis", "2 wpisy", "4 wpisy", "5 wpisów", "11 wpisów",
      "12 wpisów", "14 wpisów", "21 wpisów", "22 wpisy", "25 wpisów", "101 wpisów",
    ]);
  });
  it("English one/other forms", () => {
    expect(counts.map((count) => translate("en", "count.posts", { count }))).toEqual([
      "0 posts", "1 post", "2 posts", "4 posts", "5 posts", "11 posts",
      "12 posts", "14 posts", "21 posts", "22 posts", "25 posts", "101 posts",
    ]);
  });
});

describe("number formatting (A26)", () => {
  it("uses locale group and decimal separators", () => {
    expect(formatNumberValue(1234.5, "en")).toBe("1,234.5");
    // Polish: non-breaking space group separator, comma decimal
    // (CLDR groups Polish numbers only from five digits up).
    expect(formatNumberValue(12345.5, "pl")).toBe("12\u00A0345,5");
    expect(formatNumberValue(1234.5, "pl")).toBe("1234,5");
    expect(formatNumberValue(1234567, "de")).toBe("1.234.567");
  });
  it("compact and percent follow the locale", () => {
    expect(formatCompactNumber(1200, "en")).toBe("1.2K");
    expect(formatCompactNumber(1200, "pl")).toContain("1,2");
    expect(formatPercent(0.5, "en")).toBe("50%");
    expect(formatPercent(0.125, "pl", 1)).toContain("12,5");
    expect(formatNumberValue(Number.NaN, "en")).toBe("");
  });
});

describe("date-only and timezone handling (A26/A28)", () => {
  it("YYYY-MM-DD never shifts to the previous day", () => {
    // Parsed as UTC midnight; a local format west of UTC would say Dec 13.
    expect(formatDateOnly("2026-12-14", "en")).toContain("14");
    expect(formatDateOnly("2026-12-14", "en")).toContain("Dec");
    expect(formatDateOnly("2026-02-30", "en")).toBe("");
    expect(formatDateOnly("not-a-date", "en")).toBe("");
  });
  it("date-time honours an explicit timeZone", () => {
    const instant = "2026-12-14T21:00:00.000Z";
    expect(formatDateTime(instant, "en", { timeZone: "UTC", hour: "2-digit", hourCycle: "h23" })).toContain("21");
    expect(formatDateTime(instant, "en", { timeZone: "Europe/Warsaw", hour: "2-digit", hourCycle: "h23" })).toContain("22");
  });
});

describe("hex normalization (A29)", () => {
  it("one canonical uppercase form", () => {
    expect(normalizeHexColor("#149bf3")).toBe("#149BF3");
    expect(normalizeHexColor("#F7F8FA")).toBe("#F7F8FA");
    expect(normalizeHexColor("abc")).toBe("#AABBCC");
    expect(normalizeHexColor("#12")).toBeNull();
    expect(normalizeHexColor("blue")).toBeNull();
    expect(normalizeHexColor(undefined)).toBeNull();
  });
});

describe("device names instead of raw UA (A26)", () => {
  it("parses browser and OS", () => {
    expect(parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36"))
      .toEqual({ browser: "Chrome", os: "Windows" });
    expect(parseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"))
      .toEqual({ browser: "Safari", os: "iPhone" });
    expect(parseUserAgent("Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0"))
      .toEqual({ browser: "Firefox", os: "Linux" });
    expect(parseUserAgent("curl/8.0")).toEqual({ browser: null, os: null });
  });
  it("localizes the label and falls back to unknown device", () => {
    const ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0";
    expect(formatDeviceName(ua, "en")).toBe("Chrome on Windows");
    expect(formatDeviceName(ua, "pl")).toBe("Chrome na Windows");
    expect(formatDeviceName(null, "pl")).toBe("Nieznane urządzenie");
    expect(formatDeviceName("curl/8.0", "en")).toBe("Unknown device");
  });
});
