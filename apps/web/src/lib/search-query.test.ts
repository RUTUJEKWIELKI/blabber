import { describe, expect, it } from "vitest";

import { parseSearchInput, searchRequestKey } from "./search-query";

describe("search input state (A03)", () => {
  it("plain phrase searches people and posts", () => {
    expect(parseSearchInput("test")).toEqual({
      term: "test", hasQuery: true, hashtag: undefined,
      peopleTerm: "test", postQuery: "test",
    });
  });

  it("hashtag term searches posts by tag only", () => {
    const parsed = parseSearchInput("#test");
    expect(parsed.hashtag).toBe("test");
    expect(parsed.peopleTerm).toBe("");
    expect(parsed.postQuery).toBeUndefined();
    expect(parseSearchInput("#żółć").hashtag).toBe("żółć");
  });

  it("@name searches the author without the @ for people", () => {
    const parsed = parseSearchInput("@rutujek");
    expect(parsed.hashtag).toBeUndefined();
    expect(parsed.peopleTerm).toBe("rutujek");
    expect(parsed.postQuery).toBe("@rutujek");
  });

  it("clearing the input clears every derived query", () => {
    for (const raw of ["", "   "]) {
      const parsed = parseSearchInput(raw);
      expect(parsed.hasQuery).toBe(false);
      expect(parsed.hashtag).toBeUndefined();
      expect(parsed.peopleTerm).toBe("");
      expect(parsed.postQuery).toBeUndefined();
    }
  });

  it("changing the query changes the request identity (no stale overwrite)", () => {
    expect(searchRequestKey("test", "latest")).not.toBe(searchRequestKey("test2", "latest"));
    expect(searchRequestKey("test", "latest")).not.toBe(searchRequestKey("test", "top"));
    // Whitespace-only edits are the same search, not a new request.
    expect(searchRequestKey("  test ", "latest")).toBe(searchRequestKey("test", "latest"));
    expect(parseSearchInput("  żółć   gęślą ").term).toBe("żółć gęślą");
  });

  it("operators and quoted phrases pass through to the API untouched", () => {
    expect(parseSearchInput('from:@ola "jest test"').postQuery).toBe('from:@ola "jest test"');
    expect(parseSearchInput("#test feed").hashtag).toBeUndefined();
  });
});
