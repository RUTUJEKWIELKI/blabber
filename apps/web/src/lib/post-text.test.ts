import { describe, expect, it } from "vitest";

import { parseHashtags, parseMentions, tokenizePostText } from "./post-text";
import { getAvatarToken } from "./user";

describe("post text parsing", () => {
  it("parses hashtags, lowercases, and dedupes them", () => {
    expect(parseHashtags("Spacer #Kraków i #kraków oraz #123")).toEqual(["kraków"]);
  });

  it("parses mentions and skips e-mail addresses", () => {
    expect(parseMentions("Cześć @Ola_K, napisz na ola@example.com albo @jan")).toEqual([
      "ola_k",
      "jan",
    ]);
  });

  it("tokenizes urls, hashtags, and mentions in order", () => {
    const tokens = tokenizePostText("Zobacz https://example.com/a. #temat @ola");
    expect(tokens.map((token) => token.kind)).toEqual([
      "text",
      "url",
      "text",
      "hashtag",
      "text",
      "mention",
    ]);
    expect(tokens[1]).toMatchObject({ href: "https://example.com/a" });
  });

  it("ignores hashtags and mentions inside code and URLs", () => {
    expect(parseHashtags("`#code` #real https://example.com/#frag")).toEqual(["real"]);
    expect(parseMentions("`@codeuser` @realuser")).toEqual(["realuser"]);
  });

  it("assigns a stable avatar token per name", () => {
    expect(getAvatarToken("Ola Kowalska")).toBe(getAvatarToken("ola kowalska"));
    expect(getAvatarToken("Ola Kowalska")).toBeGreaterThanOrEqual(1);
    expect(getAvatarToken("Ola Kowalska")).toBeLessThanOrEqual(6);
  });
});
