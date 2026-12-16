import { describe, expect, it } from "vitest";

import {
  clampCount,
  conversationFiltersExpandedByDefault,
  displayViewCount,
  isTaskViewPath,
  MIN_TRENDING_POSTS,
  trendingTags,
} from "./feed-ui";

describe("feed-ui rules (A17–A23)", () => {
  it("trending threshold is the same everywhere: 1-post tags never trend", () => {
    expect(MIN_TRENDING_POSTS).toBeGreaterThan(1);
    expect(
      trendingTags([
        { tag: "one", count: 1 },
        { tag: "two", count: 2 },
        { tag: "many", count: 9 },
      ]).map((t) => t.tag),
    ).toEqual(["two", "many"]);
    expect(trendingTags(undefined)).toEqual([]);
    expect(trendingTags([])).toEqual([]);
  });

  it("view counter never reads 0 on a visible post", () => {
    expect(displayViewCount(0)).toBe(1);
    expect(displayViewCount(undefined)).toBe(1);
    expect(displayViewCount(null)).toBe(1);
    expect(displayViewCount(42)).toBe(42);
  });

  it("optimistic counters clamp at zero", () => {
    expect(clampCount(-1)).toBe(0);
    expect(clampCount(3)).toBe(3);
  });

  it("rail hides in task views only", () => {
    expect(isTaskViewPath("/messages")).toBe(true);
    expect(isTaskViewPath("/messages/abc")).toBe(true);
    expect(isTaskViewPath("/settings")).toBe(true);
    expect(isTaskViewPath("/personalize")).toBe(true);
    expect(isTaskViewPath("/home")).toBe(false);
    expect(isTaskViewPath("/explore")).toBe(false);
    expect(isTaskViewPath("/messages-archive")).toBe(false);
  });

  it("conversation filters collapse for a handful of conversations", () => {
    expect(
      conversationFiltersExpandedByDefault({ total: 1, customFolders: 0, folder: "all" }),
    ).toBe(false);
    expect(
      conversationFiltersExpandedByDefault({ total: 6, customFolders: 0, folder: "all" }),
    ).toBe(true);
    expect(
      conversationFiltersExpandedByDefault({ total: 1, customFolders: 1, folder: "all" }),
    ).toBe(true);
    // While a non-default folder is active the way back stays visible.
    expect(
      conversationFiltersExpandedByDefault({ total: 1, customFolders: 0, folder: "archived" }),
    ).toBe(true);
  });
});
