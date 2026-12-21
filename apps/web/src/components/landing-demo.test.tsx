import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { translate, type MessageKey } from "@/lib/i18n";
import { LandingDemo } from "./landing-demo";

const t = (key: MessageKey) => translate("en", key);

describe("landing sample", () => {
  beforeEach(() => {
    localStorage.setItem("incommon:language", "en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem("incommon:language");
  });

  it("labels the fiction and links its views to keyboard-accessible panels", async () => {
    const user = userEvent.setup();
    render(<LandingDemo />);

    const example = screen.getByRole("figure", { name: t("landing.demo.label") });
    expect(example).toHaveAttribute("id", "podglad");
    expect(example).toHaveAttribute("tabindex", "-1");
    const tabs = within(example).getByRole("tablist", { name: t("landing.preview") });
    expect(within(tabs).getAllByRole("tab")).toHaveLength(3);

    async function checkView(view: MessageKey, text: MessageKey) {
      const current = within(tabs).getByRole("tab", { selected: true });
      expect(current).toHaveFocus();
      expect(current).toHaveAccessibleName(t(view));
      await waitFor(() => {
        const panel = within(example).getByRole("tabpanel");
        expect(panel).toHaveAccessibleName(t(view));
        expect(current).toHaveAttribute("aria-controls", panel.id);
        expect(panel).toHaveTextContent(t(text));
      });
    }

    await user.tab();
    await checkView("landing.demo.feed", "landing.demo.post");
    await user.keyboard("{ArrowRight}");
    await checkView("landing.demo.messages", "landing.demo.ask");
    expect(screen.getByRole("tabpanel")).toHaveTextContent(t("landing.demo.answer"));
    expect(screen.getByRole("tabpanel")).toHaveTextContent(t("landing.demo.reply"));
    await user.keyboard("{End}");
    await checkView("landing.demo.profile", "landing.demo.bio");
    await user.keyboard("{Home}");
    await checkView("landing.demo.feed", "landing.demo.post");
    await user.keyboard("{ArrowLeft}");
    await checkView("landing.demo.profile", "landing.demo.bio");
    const feedPanelId = within(tabs).getByRole("tab", { name: t("landing.demo.feed") }).getAttribute("aria-controls")!;
    const feedPanel = document.getElementById(feedPanelId)!;
    expect(feedPanel).toHaveAttribute("inert");
    expect(feedPanel.querySelectorAll('button[tabindex="-1"]')).toHaveLength(2);
    await user.tab();
    expect(screen.getByRole("tabpanel")).toHaveFocus();
  });

  it("keeps likes and bookmarks in this example only, never on a real account", async () => {
    const user = userEvent.setup();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { unmount } = render(<LandingDemo />);

    for (const key of ["landing.demoLikePost", "landing.demoSavePost"] as const) {
      const toggle = screen.getByRole("button", { name: t(key) });
      expect(toggle).toHaveAttribute("aria-pressed", "false");
      await user.click(toggle);
      expect(toggle).toHaveAttribute("aria-pressed", "true");
    }

    expect(screen.getByRole("button", { name: t("landing.demoLikePost") })).toHaveTextContent(t("landing.demoLiked"));
    expect(screen.getByRole("button", { name: t("landing.demoSavePost") })).toHaveTextContent(t("landing.demoSaved"));

    await user.click(screen.getByRole("tab", { name: t("landing.demo.profile") }));
    await user.click(screen.getByRole("tab", { name: t("landing.demo.feed") }));
    expect(screen.getAllByRole("button", { pressed: true })).toHaveLength(2);
    unmount();
    render(<LandingDemo />);
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });
});
