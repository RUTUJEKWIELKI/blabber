import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider, translate } from "@/lib/i18n";
import { setLanguage } from "@/lib/preferences";
import { ReactionPicker, StickerPicker } from "./chat/stickers";
import { ContentSwatches } from "./content-swatches";
import { ContentTabs } from "./content-tabs";

afterEach(() => {
  cleanup();
  setLanguage("en");
  window.localStorage.removeItem("incommon:language");
});

function FeedTabs() {
  const [active, setActive] = useState("recent");
  return (
    <ContentTabs
      label="Feed"
      panelId="feed-panel"
      tabs={[
        { id: "recent", label: "Recent" },
        { id: "all", label: "All", disabled: true },
        { id: "quiet", label: "Quiet" },
      ]}
      active={active}
      onChange={setActive}
    />
  );
}

describe("content controls", () => {
  it("uses a single tab stop, wraps and skips unavailable tabs without focusing the panel", async () => {
    const user = userEvent.setup();
    render(<FeedTabs />);
    const recent = screen.getByRole("tab", { name: "Recent", selected: true });
    const quiet = screen.getByRole("tab", { name: "Quiet" });
    await user.tab();
    expect(document.activeElement).toBe(recent);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(quiet);
    expect(quiet.tabIndex).toBe(0);
    expect(recent.tabIndex).toBe(-1);
    expect(quiet.getAttribute("aria-selected")).toBe("true");
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(recent);
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(quiet);
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(recent);
    await user.keyboard("{End}");
    expect(document.activeElement).toBe(quiet);
  });

  it("changes swatch names when switching languages without altering the selected API id", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    setLanguage("en");
    render(
      <I18nProvider>
        <ContentSwatches label="Palette" options={["green", "plum"]} value="plum" onChange={onChange} swatches={{}} />
      </I18nProvider>,
    );
    expect(screen.getByRole("button", { name: "Plum", pressed: true })).toBeTruthy();
    act(() => setLanguage("pl"));
    expect(screen.getByRole("button", { name: "Śliwkowy", pressed: true })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Kolor motywu" }));
    expect(onChange).toHaveBeenCalledWith("green");
  });

  it("translates sticker and reaction actions, not the content sent", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    setLanguage("pl");
    render(
      <I18nProvider>
        <StickerPicker onPick={onPick} />
        <ReactionPicker onPick={onPick} />
      </I18nProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Wyślij naklejkę: WOW" }));
    await user.click(screen.getByRole("button", { name: "Zareaguj: ❤️" }));
    expect(onPick.mock.calls).toEqual([["WOW"], ["❤️"]]);
  });

  it("picks the right notification form for a grouped count in Polish", () => {
    expect(translate("pl", "contentUi.notifications", { count: 1 })).toBe("1 powiadomienie");
    expect(translate("pl", "contentUi.notifications", { count: 2 })).toBe("2 powiadomienia");
    expect(translate("pl", "contentUi.notifications", { count: 5 })).toBe("5 powiadomień");
    expect(translate("pl", "contentUi.notifications", { count: 12 })).toBe("12 powiadomień");
  });
});
