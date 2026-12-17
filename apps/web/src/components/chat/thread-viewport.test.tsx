import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { ThreadViewport } from "./thread-viewport";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function timeline() {
  localStorage.setItem("incommon:language", "en");
  // jsdom has no layout engine. Fix only the DOM geometry; exercise actual
  // component effects, scroll events, focus, visibility changes and rendering.
  let height = 900;
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => height);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(300);
  const read = vi.fn();
  const metrics = vi.fn();
  const view = (last?: string, confirmed = last, active = true) => (
    <I18nProvider>
      <ThreadViewport active={active} latestId={last} confirmedId={confirmed} wallpaper="" onRead={read} onMetrics={metrics}>
        <p>{last}</p>
      </ThreadViewport>
    </I18nProvider>
  );
  const { rerender } = render(view(undefined));
  const region = screen.getByRole("region", { name: "Messages" });
  return {
    region, read, metrics,
    setPanel: (active: boolean, last: string) => rerender(view(last, last, active)),
    arrive: (id: string, confirmed = id) => { height += 160; rerender(view(id, confirmed)); },
    scroll: (position: number) => { region.scrollTop = position; fireEvent.scroll(region); },
    bottom: () => height - 300,
  };
}

const jump = () => screen.queryByRole("button", { name: "Jump to latest message" });

describe("conversation reading position", () => {
  it("follows the live edge on first load, appends, and an optimistic confirmation", () => {
    const { region, read, arrive, bottom, metrics } = timeline();
    expect(read).not.toHaveBeenCalled();
    arrive("received-1");
    expect(region.scrollTop).toBe(bottom());
    expect(read).toHaveBeenCalledTimes(1);
    arrive("local-send", "received-1");
    expect(region.scrollTop).toBe(bottom());
    expect(read).toHaveBeenCalledTimes(1);
    arrive("confirmed-send");
    expect(region.scrollTop).toBe(bottom());
    expect(read).toHaveBeenCalledTimes(2);
    expect(metrics).toHaveBeenLastCalledWith({ scrollTop: bottom(), viewportHeight: 300, following: true });
    expect(jump()).toBeNull();
  });

  it("holds the reading position through successive arrivals, then jumps, focuses the region, and resumes", () => {
    const { region, read, arrive, scroll, bottom } = timeline();
    arrive("first");
    scroll(120);
    expect(jump()).toBeVisible();
    arrive("second");
    arrive("third");
    expect(region.scrollTop).toBe(120);
    expect(read).toHaveBeenCalledTimes(1);
    jump()!.focus();
    fireEvent.click(jump()!);
    expect(region).toHaveFocus();
    expect(region.scrollTop).toBe(bottom());
    expect(jump()).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    arrive("fourth");
    expect(region.scrollTop).toBe(bottom());
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("keeps a paused reading position while conversation settings are open", () => {
    const { read, arrive, scroll, setPanel } = timeline();
    arrive("first");
    scroll(120);
    setPanel(false, "first");
    expect(screen.queryByRole("region", { name: "Messages" })).toBeNull();
    setPanel(false, "second");
    fireEvent(document, new Event("visibilitychange"));
    setPanel(true, "second");
    expect(screen.getByRole("region", { name: "Messages" }).scrollTop).toBe(120);
    expect(jump()).toBeVisible();
    expect(read).toHaveBeenCalledTimes(1);
    fireEvent.click(jump()!);
    expect(read).toHaveBeenCalledTimes(2);
    setPanel(false, "second");
    setPanel(true, "second");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("resumes on manual return, without acknowledging unseen or duplicate messages in a hidden tab", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const { region, read, arrive, scroll, bottom } = timeline();
    arrive("first");
    scroll(bottom() - 70);
    visibility.mockReturnValue("hidden");
    arrive("second");
    scroll(bottom() - 0.5);
    expect(jump()).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(document, new Event("visibilitychange"));
    expect(read).toHaveBeenCalledTimes(2);
    arrive("third");
    expect(region.scrollTop).toBe(bottom());
  });
});
