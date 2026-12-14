import { describe, expect, it } from "vitest";
import { containsMutedWord, escapeXml, parseSearchOperators, pollPercent, postCardSvg } from "./features";
describe("67 things helpers", () => {
  it("parses search operators", () => {
    expect(parseSearchOperators("from:@Ola #Krakow hello world")).toEqual({ text: "hello world", fromUsername: "ola", hashtag: "krakow" });
    expect(parseSearchOperators("plain")).toEqual({ text: "plain", fromUsername: null, hashtag: null });
  });
  it("matches muted words case-insensitively", () => {
    expect(containsMutedWord("No SPAM here", ["spam"])).toBe(true);
    expect(containsMutedWord("calm post", ["spam"])).toBe(false);
  });
  it("computes poll percentages", () => {
    expect(pollPercent(1, 4)).toBe(25); expect(pollPercent(0, 0)).toBe(0);
  });
  it("escapes XML and post card SVG", () => {
    expect(escapeXml(`<a & "b">`)).toBe("&lt;a &amp; &quot;b&quot;&gt;");
    expect(postCardSvg({content:"<script>alert(1)</script>",author:{name:"Ola",username:"ola"},createdAt:"2026-12-14T00:00:00Z"})).not.toContain("<script>");
  });
});
