import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeDeviceCopy } from "./native-device";

describe("native encrypted device management translations", () => {
  it("provides all labels in all 26 languages without fallback", () => {
    const keys = Object.keys(nativeDeviceCopy("en")).sort();
    const tuples = SUPPORTED_LANGUAGES.map(language => {
      const copy = nativeDeviceCopy(language);
      expect(Object.keys(copy).sort(), language).toEqual(keys);
      for (const value of Object.values(copy)) expect(value.trim().length, language).toBeGreaterThan(0);
      return JSON.stringify(copy);
    });
    expect(keys).toHaveLength(13);
    expect(new Set(tuples).size).toBe(26);
  });
  it("does not claim active keys are recoverable or participant copies are erased", () => {
    const copy = nativeDeviceCopy("en");
    expect(copy.boundary).toContain("cannot export or restore active encryption keys");
    expect(copy.boundary).toContain("Ordinary messages are unchanged.");
    expect(copy.revokeWarning).toContain("Copies already held by participants are not erased");
    expect(copy.forgetWarning).toContain("Saved contact fingerprints are kept");
    expect(copy.forgetWarning).toContain("Old encrypted history will be unavailable here");
    expect(copy.forgetWarning).toContain("does not securely erase copies");
  });
});
