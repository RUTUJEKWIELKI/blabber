import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeDmCopy } from "./native-dm";

describe("native encrypted DM pilot translations", () => {
  it("defines every distinct pilot label in all supported languages without fallback", () => {
    const expectedKeys = Object.keys(nativeDmCopy("en")).sort();
    expect(expectedKeys).toEqual([
      "agree",
      "blocked",
      "boundary",
      "compare",
      "fingerprint",
      "invalidated",
      "refresh",
      "request",
      "setup",
      "title",
    ]);
    const tuples = SUPPORTED_LANGUAGES.map((language) => {
      const copy = nativeDmCopy(language);
      expect(Object.keys(copy).sort(), language).toEqual(expectedKeys);
      for (const [label, value] of Object.entries(copy)) {
        expect(value.trim().length, language + ":" + label).toBeGreaterThan(0);
      }
      return JSON.stringify(copy);
    });
    expect(tuples).toHaveLength(26);
    expect(new Set(tuples).size).toBe(SUPPORTED_LANGUAGES.length);
  });

  it("keeps ordinary messaging separate and does not promise to reopen the test generation", () => {
    const english = nativeDmCopy("en");
    expect(english.boundary).toContain("Ordinary messages and old history remain unencrypted end to end.");
    expect(english.boundary).toContain("You can still send ordinary messages separately.");
    expect(english.agree).toBe("Agree to this encrypted test conversation");
    expect(english.invalidated).toBe("This test conversation is closed and cannot be reopened here. Ordinary messages are unchanged.");

    const polish = nativeDmCopy("pl");
    expect(polish.boundary).toContain("Nadal możesz wysyłać zwykłe wiadomości osobno.");
    expect(polish.invalidated).toContain("nie można jej tutaj wznowić");
  });
});
