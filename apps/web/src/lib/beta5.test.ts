import { describe, expect, it } from "vitest";

import {
  applyPersonalization, autoThemeAt, calendarGrid, canvasFilter, cropRect,
  DEFAULT_FILTERS, DEFAULT_PERSONALIZATION, highlightSegments,
  journalDayCounts, minuteToTime, orderModules, parsePersonalizationImport,
  timeToMinute,
} from "./beta5";

describe("beta5 time helpers", () => {
  it("round-trips minutes and time inputs", () => {
    expect(minuteToTime(22 * 60 + 30)).toBe("22:30");
    expect(minuteToTime(null)).toBe("");
    expect(timeToMinute("07:05")).toBe(425);
    expect(timeToMinute("24:00")).toBeNull();
    expect(timeToMinute("")).toBeNull();
  });
  it("auto theme follows the light window, wrapping included", () => {
    expect(autoThemeAt(8 * 60, 7 * 60, 19 * 60)).toBe("light");
    expect(autoThemeAt(21 * 60, 7 * 60, 19 * 60)).toBe("dark");
    expect(autoThemeAt(6 * 60, 7 * 60, 19 * 60)).toBe("dark");
  });
});

describe("beta5 personalization", () => {
  it("applies css variables and reports auto theme", () => {
    const root = document.createElement("html");
    const choice = applyPersonalization({
      ...DEFAULT_PERSONALIZATION,
      theme: { primary: "#123abc", radius: 18 },
      autoTheme: true, hiddenModules: ["live"],
    }, root, new Date(2026, 11, 14, 10, 0));
    expect(choice).toBe("light");
    expect(root.style.getPropertyValue("--primary")).toBe("#123abc");
    expect(root.style.getPropertyValue("--radius")).toBe("18px");
    expect(root.dataset.hiddenModules).toBe("live");
  });
  it("parses imports and rejects garbage", () => {
    const parsed = parsePersonalizationImport(JSON.stringify({
      theme: { primary: "#aabbcc", background: "red" },
      defaultPage: "common", hiddenModules: ["live", 3],
      shortcuts: { search: "s", bad: "toolong" },
    }));
    expect(parsed?.theme.primary).toBe("#aabbcc");
    expect(parsed?.theme.background).toBeUndefined();
    expect(parsed?.hiddenModules).toEqual(["live"]);
    expect(parsed?.shortcuts).toEqual({ search: "s" });
    expect(parsePersonalizationImport("not json")).toBeNull();
    expect(parsePersonalizationImport("[1]")).toBeNull();
  });
  it("orders modules and drops hidden ones", () => {
    expect(orderModules(
      ["home", "live", "daily", "common"],
      { order: ["common", "home"], hidden: ["daily"] },
      ["live"],
    )).toEqual(["common", "home"]);
  });
});

describe("beta5 search + journal helpers", () => {
  it("highlights query hits", () => {
    expect(highlightSegments("Hello Reading", "reading")).toEqual([
      { text: "Hello ", hit: false }, { text: "Reading", hit: true },
    ]);
  });
  it("builds a Monday-first calendar grid", () => {
    const grid = calendarGrid(2026, 12); // Dec 2026 starts on Tuesday
    expect(grid[0]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(grid.flat().filter(Boolean)).toHaveLength(31);
  });
  it("counts journal entries per day", () => {
    const counts = journalDayCounts([
      { entryDate: "2026-12-14T10:00:00Z" },
      { entryDate: "2026-12-14T20:00:00Z" },
      { entryDate: "2026-11-14T20:00:00Z" },
    ], 2026, 12);
    expect(counts.get(14)).toBe(2);
    expect(counts.size).toBe(1);
  });
});

describe("beta5 media editor geometry", () => {
  it("center-crops to ratios", () => {
    expect(cropRect(1600, 900, "1:1")).toEqual({ x: 350, y: 0, width: 900, height: 900 });
    expect(cropRect(900, 1600, "16:9")).toEqual({ x: 0, y: 547, width: 900, height: 506 });
    expect(cropRect(800, 600, "free")).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });
  it("builds a canvas filter string", () => {
    expect(canvasFilter(DEFAULT_FILTERS)).toContain("brightness(100%)");
    expect(canvasFilter({ ...DEFAULT_FILTERS, grayscale: 50 })).toContain("grayscale(50%)");
  });
});
