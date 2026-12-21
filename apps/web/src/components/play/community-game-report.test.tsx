import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { gameReportCopy, gameReportReasons } from "@/lib/i18n/community-game-reports";
import { setLanguage, SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { CommunityGameReport } from "./community-game-report";

const api = vi.hoisted(() => ({ submit: vi.fn() }));
vi.mock("@/utils/trpc", () => ({ trpcClient: { communityGameReports: { submit: { mutate: api.submit } } } }));
let cache: QueryClient;
beforeEach(() => {
  setLanguage("en");
  api.submit.mockReset().mockResolvedValue({reported: true});
  cache = new QueryClient({defaultOptions: {mutations: {retry: false}}});
});
afterEach(() => { cache.clear(); setLanguage("en"); });
function start() {
  render(<QueryClientProvider client={cache}><I18nProvider><CommunityGameReport id="g1" title="Rainbow Road" /></I18nProvider></QueryClientProvider>);
  return userEvent.setup();
}

describe("reporting an arcade game", () => {
  it("requires an explicit reason and submission, never visits the game, and sends only the game ID and reason", async () => {
    const user = start();
    expect(api.submit).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Report game: Rainbow Road" }));
    const dialog = screen.getByRole("dialog", { name: "Report game: Rainbow Road" });
    const send = within(dialog).getByRole("button", {name: "Send report"});
    expect(send).toBeDisabled();
    await user.click(within(dialog).getByRole("radio", {name: "Phishing or credential theft"}));
    expect(api.submit).not.toHaveBeenCalled();
    expect(document.querySelector("a[href],iframe,img,textarea")).toBeNull();
    await user.click(send);
    expect(await screen.findByText("Report sent. Thank you.")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.submit).toHaveBeenCalledExactlyOnceWith({id: "g1", reason: "phishing"});
  });

  it("cancels without submitting, then starts with no selection", async () => {
    const user = start();
    const open = screen.getByRole("button", {name: "Report game: Rainbow Road"});
    await user.click(open);
    await user.click(screen.getByRole("radio", {name: "Broken link"}));
    await user.keyboard("{Escape}");
    expect(api.submit).not.toHaveBeenCalled();
    expect(open).toHaveFocus();
    await user.click(open);
    expect(screen.getByRole("button", {name: "Send report"})).toBeDisabled();
  });

  it("preserves the selection after a failed request and does not retry automatically", async () => {
    api.submit.mockRejectedValueOnce(new Error("Failure"));
    const user = start();
    await user.click(screen.getByRole("button", {name: /Report game:/}));
    await user.click(screen.getByRole("radio", {name: "Spam"}));
    await user.click(screen.getByRole("button", {name: "Send report"}));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("radio", {name: "Spam"})).toBeChecked();
    expect(api.submit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", {name: "Send report"}));
    expect(await screen.findByText("Report sent. Thank you.")).toBeVisible();
    expect(api.submit).toHaveBeenCalledTimes(2);
  });

  it("localizes each game-specific label for every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const copy = gameReportCopy(language, "spam", "other");
      expect(copy.reportGame.trim()).toBeTruthy();
      expect(copy.lastReported.trim()).toBeTruthy();
      for (const reason of gameReportReasons) expect(copy.reasons[reason].trim()).toBeTruthy();
    }
    expect(gameReportCopy("pl", "Spam", "Inne").reasons.phishing).toBe("Wyłudzanie danych logowania");
  });
});
