import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeRequiredCopy } from "./native-required";

describe("required encrypted messaging copy", () => {
  it("provides every required label in all 26 locales without English fallback", () => {
    const english = nativeRequiredCopy("en"), keys = Object.keys(english).sort();
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for(const language of SUPPORTED_LANGUAGES) {
      const copy = nativeRequiredCopy(language);
      expect(Object.keys(copy).sort(), language).toEqual(keys);
      for(const value of Object.values(copy)) expect(value.trim().length, language).toBeGreaterThan(0);
      if(language!=="en") expect(copy.boundary, language).not.toBe(english.boundary);
    }
  });
  it("distinguishes required setup from a locally verified group and explains limited recovery", () => {
    const copy = nativeRequiredCopy("en");
    expect(copy.required).not.toBe(copy.ready);
    expect(copy.boundary).toContain("Every selected device");
    expect(copy.invitation).toContain("device verification");
    expect(copy.unavailable).toContain("Sending remains locked");
    expect(copy.archiveBoundary).toContain("not active device keys");
    expect(copy.noLegacy).toContain("No ordinary message history");
  });
});
