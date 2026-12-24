import { describe, expect, it } from "vitest";
import { starterSpaces } from "./onboarding-spaces";
import { SUPPORTED_LANGUAGES } from "./preferences";
import { onboardingDiscoveryCopy } from "./i18n/onboarding-discovery";

function space(id: string, name: string, owner = id, description: string | null = null) {
  return { id, name, owner: { id: owner }, description, mine: false, joined: false, hasPublicChannel: true };
}

describe("first-session Space suggestions", () => {
  it("uses only eligible directory cards, preferring explicit whole-word matches over recency", () => {
    const rows = [
      { ...space("own", "Chess"), mine: true }, { ...space("joined", "Chess"), joined: true },
      { ...space("private", "Chess"), hasPublicChannel: false },
      space("none", "Orchess"), space("body", "Local hobbyists", "a", "Schach, Bücher"),
      space("name", "Schach am Abend", "b"), space("second", "Chess", "b"),
    ];
    expect(starterSpaces(rows, ["chess"], () => "Schach", "de").map(item => item.id)).toEqual(["name", "body", "none"]);
    expect(starterSpaces(rows, [], () => "").map(item => item.id)).toEqual(["none", "body", "name"]);
    expect(starterSpaces([], ["chess"], () => "Chess")).toEqual([]);
    expect(starterSpaces([null, { name: "Missing policy" }, { ...rows[3], owner: null }], [], () => "")).toEqual([]);
  });

  it("segments Japanese recommendations and supplies every supported locale", () => {
    const rows = [space("a", "散歩"), space("b", "ゲーム好き")];
    expect(starterSpaces(rows, ["gaming"], () => "ゲーム", "ja")[0]?.id).toBe("b");
    for (const locale of SUPPORTED_LANGUAGES) {
      expect(Object.values(onboardingDiscoveryCopy(locale)).every(value => value.trim().length > 0)).toBe(true);
    }
  });
});
