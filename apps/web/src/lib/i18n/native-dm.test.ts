import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeDmCopy, nativeDmRestartCopy } from "./native-dm";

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

  it("localizes explicit fresh-generation confirmation and pending retry across all 26 languages", () => {
    const tuples = SUPPORTED_LANGUAGES.map((language) => {
      const copy = nativeDmRestartCopy(language);
      expect(Object.keys(copy).sort(), language).toEqual([
        "restart", "restartBoundary", "restartLimit", "restartPending",
      ]);
      for (const [label, value] of Object.entries(copy)) {
        expect(value.trim().length, language + ":" + label).toBeGreaterThan(0);
      }
      return JSON.stringify(copy);
    });
    expect(tuples).toHaveLength(26);
    expect(new Set(tuples).size).toBe(26);
  });

  it("explains new consent, closed old group, no copied history, and unchanged ordinary messages", () => {
    const copy = nativeDmRestartCopy("en");
    expect(copy.restartBoundary).toContain("fresh verification and consent");
    expect(copy.restartBoundary).toContain("cannot send or receive new messages");
    expect(copy.restartBoundary).toContain("old history is not copied");
    expect(copy.restartBoundary).toContain("Ordinary messages are unchanged.");
    expect(copy.restartPending).toContain("same request");
    expect(copy.restartPending).toContain("no other group will be created automatically");
    expect(copy.restartLimit).toContain("eight-generation test limit");
    expect(nativeDmRestartCopy("pl").restartBoundary).toContain("stara historia nie zostanie skopiowana");
  });
});
