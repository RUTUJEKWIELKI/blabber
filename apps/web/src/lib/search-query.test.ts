import { describe, expect, it } from "vitest";

import { parseSearchInput, privateSearchOptions, searchParams, searchRange, searchRequestKey } from "./search-query";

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

  it("@name preserves exact-handle intent for both people and posts", () => {
    const parsed = parseSearchInput("@rutujek");
    expect(parsed.hashtag).toBeUndefined();
    expect(parsed.peopleTerm).toBe("@rutujek");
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

describe("shareable search filters", () => {
  it("normalizes the author, preserves accents, and makes date bounds identical across time zones", () => {
    const params = searchParams.parse({
      author: "@OLa", topic: "#Łódź".normalize("NFD"), from: "2024-02-29", to: "2024-02-29",
      sort: "top", tab: "posts", media: true,
    });
    expect(params).toEqual({ author: "ola", topic: "Łódź", from: "2024-02-29", to: "2024-02-29",
      sort: "top", tab: "posts", media: true });
    expect(searchRange(params)).toEqual({ from: "2024-02-29T00:00:00.000Z", to: "2024-02-29T23:59:59.999Z" });
    expect(searchParams.parse({ author: 123 }).author).toBe("123");
  });

  it("discards unknown fields, impossible dates and malformed filter values", () => {
    const params = searchParams.parse({
      q: "test", tab: "bad", sort: "bad", author: "not a handle", topic: "#123",
      from: "2023-02-29", to: ["x"], media: { invalid: true }, other: "unrelated",
    });
    expect(JSON.stringify(params)).toBe('{"q":"test"}');
    expect(searchRange(params)).toEqual({});
  });

  it("partitions search responses by viewer, not only the search term", () => {
    const key = [["beta5", "searchHistoryList"], { type: "query" }];
    expect(privateSearchOptions("alice").queryKeyHashFn(key)).not.toBe(privateSearchOptions("bob").queryKeyHashFn(key));
  });
});
