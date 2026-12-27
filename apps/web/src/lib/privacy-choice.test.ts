import { afterEach, describe, expect, it, vi } from "vitest";
import { CHOICE_KEY, CHOICE_LIFETIME, measurementEndpoint, readPrivacyChoice, restrictedMeasurementRoute, writePrivacyChoice } from "./privacy-choice";
import { cookieCopy } from "./i18n/cookie-copy";
import { SUPPORTED_LANGUAGES } from "./preferences";

const scope = "https://measure.example.test/vitals";
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe("browser privacy preferences", () => {
  it.each([undefined, "", "http://metrics.example.test", "https://name:pw@example.test", "https://example.test/x?sensitive=value", "https://example.test/x#hash", "data:text/html,test"])("rejects unsafe or absent collector %s", (source) => {
    expect(measurementEndpoint(source)).toBeNull();
  });
  it("supports secure absolute destinations and explicit loopback development", () => {
    expect(measurementEndpoint(scope)?.href).toBe(scope);
    expect(measurementEndpoint("http://127.0.0.1:8080/v")?.origin).toBe("http://127.0.0.1:8080");
  });
  it("does not delete unrelated storage on preference changes", () => {
    localStorage.setItem("draft", "local text");
    expect(writePrivacyChoice(scope, true)).toBe(true);
    expect(writePrivacyChoice(scope, false)).toBe(true);
    expect(readPrivacyChoice(scope)?.allowed).toBe(false);
    expect(readPrivacyChoice(scope + "s")).toBeNull();
    expect(localStorage.getItem("draft")).toBe("local text");
  });
  it("rejects corrupt, future, expired and version-mismatched choices", () => {
    const now = Date.now();
    const record = { version: 1, allowed: true, scope, savedAt: now };
    for (const raw of ["null", "{broken", JSON.stringify({ ...record, version: 2 }), JSON.stringify({ ...record, allowed: 1 }), JSON.stringify({ ...record, savedAt: now + 60_000 }), JSON.stringify({ ...record, savedAt: now - CHOICE_LIFETIME })]) {
      localStorage.setItem(CHOICE_KEY, raw);
      expect(readPrivacyChoice(scope)).toBeNull();
    }
  });
  it("fails closed if storage cannot persist a withdrawal or an opt-in", () => {
    writePrivacyChoice(scope, true);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(writePrivacyChoice(scope, false)).toBe(false);
    expect(readPrivacyChoice(scope)?.allowed).toBe(false);
    expect(localStorage.getItem(CHOICE_KEY)).toBeNull();
    expect(writePrivacyChoice(scope, true)).toBe(false);
    expect(readPrivacyChoice(scope)?.allowed).toBe(false);
    vi.restoreAllMocks(); writePrivacyChoice(scope, false);
  });
  it.each(["/identity/consent", "/oauth/authorize", "/login", "/register", "/forgot-password", "/reset-password", "/api/auth", "/cookies", "/messages", "/messages/private-id", "/settings/encryption", "/settings/%65ncryption", "/secure-messages", "/secure-messages/"])("omits the prompt and optional measurements on %s", (path) => {
    expect(restrictedMeasurementRoute(path)).toBe(true);
  });
  it("supplies every public locale without borrowing English UI", () => {
    const en = cookieCopy("en");
    for (const lang of SUPPORTED_LANGUAGES) {
      const row = cookieCopy(lang);
      expect(Object.keys(row)).toEqual(Object.keys(en));
      expect(Object.values(row).every((item) => item.trim().length > 0)).toBe(true);
      if (lang !== "en") expect(row.description).not.toBe(en.description);
    }
  });
});
