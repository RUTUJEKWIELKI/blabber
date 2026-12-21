import { describe, expect, it } from "vitest";

import { findGameChallenge, gameChallengePath, gameFromChallengeUrl } from "./game-challenge";

const origin = "https://incommon.example";
const valid = origin + "/play?game=light-grid";

describe("first-party game challenge links", () => {
  it.each(["pattern-echo", "merge-blocks", "light-grid"] as const)("opens only the %s challenge on the same origin", game => {
    const href = origin + gameChallengePath(game);
    expect(gameFromChallengeUrl(href, origin)).toBe(game);
    expect(findGameChallenge(`Try this: ${href}.`, origin)).toEqual({ game, href });
  });

  it.each([
    "https://other.example/play?game=light-grid",
    "https://incommon.example.other.example/play?game=light-grid",
    "http://incommon.example/play?game=light-grid",
    "https://incommon.example:443/play?game=light-grid",
    "https://name@incommon.example/play?game=light-grid",
    "//incommon.example/play?game=light-grid",
    "/play?game=light-grid",
    "https://incommon.example/demo?game=light-grid",
    "https://incommon.example/play/?game=light-grid",
    "https://incommon.example/skip/../play?game=light-grid",
    "https://incommon.example/play?%67ame=light-grid",
    "https://incommon.example/play?game=light%2Dgrid",
    "https://incommon.example/play?game=light-grid&game=merge-blocks",
    "https://incommon.example/play?game=light-grid&next=https://other.example/",
    "https://incommon.example/play?game=light-grid#more",
    "https://incommon.example/play?game=not-a-game",
  ])("rejects a noncanonical destination (%s)", href => {
    expect(gameFromChallengeUrl(href, origin)).toBeNull();
    expect(findGameChallenge(href, origin)).toBeNull();
  });

  it("finds the first visible authored link without promoting code or spoiler links", () => {
    const validLink = { game: "light-grid", href: valid };
    expect(findGameChallenge(`[Try this](${valid})`, origin)).toEqual(validLink);
    expect(findGameChallenge(`**${valid}** ${origin}/play?game=pattern-echo`, origin)).toEqual(validLink);
    for (const content of [
      `||${valid}||`, `\`${valid}\``, `\`\`\`\n${valid}\n\`\`\``,
      `> ${valid}`, `- ${valid}`, `# ${valid}`, `[${valid}](https://other.example/)`,
    ]) {
      expect(findGameChallenge(content, origin)).toBeNull();
    }
  });
});
