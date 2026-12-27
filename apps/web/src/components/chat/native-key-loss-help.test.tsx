import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeKeyLossCopy } from "@/lib/i18n/native-key-loss";
import { SUPPORTED_LANGUAGES, type LanguagePreference } from "@/lib/preferences";
import { NativeKeyLossHelp } from "./native-key-loss-help";

const context = vi.hoisted(() => ({ language: "en" as LanguagePreference }));
vi.mock("@/lib/i18n", () => ({ useI18n: () => context }));
afterEach(cleanup);

describe("account key loss guidance", () => {
  it.each(SUPPORTED_LANGUAGES)("discloses both recovery cases in %s without a reset action", async language => {
    context.language = language;
    const copy = nativeKeyLossCopy(language);
    const { container } = render(<NativeKeyLossHelp />);
    const summary = screen.getByText(copy.summary);
    const disclosure = summary.closest("details")!;
    expect(disclosure.open).toBe(false);
    await userEvent.click(summary);
    expect(disclosure.open).toBe(true);
    for (const sentence of Object.values(copy)) expect(screen.getByText(sentence)).toBeVisible();
    expect(container.querySelector("button, input, textarea, form, a")).toBeNull();
    await userEvent.click(summary);
    expect(disclosure.open).toBe(false);
  });

  it("uses localized answers, not English placeholders", () => {
    for (const key of ["summary", "workingTitle", "workingBody", "lostTitle", "lostBody"] as const) {
      expect(new Set(SUPPORTED_LANGUAGES.map(language => nativeKeyLossCopy(language)[key])).size).toBe(SUPPORTED_LANGUAGES.length);
    }
  });

  it("distinguishes device authorization from saved history and prevents accidental reset", () => {
    const copy = nativeKeyLossCopy("en");
    expect(copy.purpose).toMatch(/not to recover old messages.*[Nn]ever share/);
    expect(copy.workingBody).toContain("Don’t clear its site data or reset your key");
    expect(copy.lostBody).toContain("does not erase your contacts’ copies");
    expect(copy.resetWarning).toMatch(/revokes all.*not be able to read old.*contacts must confirm/i);
  });
});
