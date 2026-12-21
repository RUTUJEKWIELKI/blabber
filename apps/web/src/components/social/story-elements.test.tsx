import { registerOverlay } from "@blabber/ui/components/overlay";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoryElements, type StoryCanvasEditor } from "./story-elements";
import type { SocialStory } from "./types";

const story: SocialStory = {
  id: "preview", userId: "owner", mediaUrl: null, text: null, background: "green",
  createdAt: "2026-01-02T03:04:05Z", expiresAt: "2026-01-03T03:04:05Z", seen: false, mine: true,
  audience: "everyone", customAudience: [], archived: false, highlightId: null, mediaType: "text",
  coAuthors: [], myCoAuthorStatus: null,
  elements: [{ id: "fire", type: "sticker", emoji: "🔥", x: 50, y: 50, size: 44 }],
};

function mount(editor?: StoryCanvasEditor) {
  return render(<QueryClientProvider client={new QueryClient()}>
    <section><StoryElements story={story} interactive={false} editor={editor} /></section>
  </QueryClientProvider>);
}

function setup() {
  const change = vi.fn();
  const select = vi.fn();
  mount({ selectedId: "fire", onSelect: select, onMove: change });
  const button = screen.getByRole("button", { name: "Sticker: 🔥" });
  const layer = button.parentElement!;
  const canvas = layer.parentElement!;
  vi.spyOn(layer, "getBoundingClientRect").mockReturnValue(new DOMRect(178, 278, 44, 44));
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 600));

  // jsdom does not dispatch native pointer capture events.
  let captured: number | null = null;
  button.setPointerCapture = (id) => { captured = id; };
  button.hasPointerCapture = (id) => captured === id;
  button.releasePointerCapture = () => { captured = null; };
  const contact = { pointerId: 7, isPrimary: true, button: 0, clientX: 211, clientY: 310, pointerType: "touch" };
  return { button, layer, change, select, contact };
}

beforeEach(() => localStorage.setItem("incommon:language", "en"));
afterEach(() => { localStorage.removeItem("incommon:language"); });

describe("story editing handles", () => {
  it("previews a touch drag from the grab point and commits only its final position", () => {
    const { button, layer, change, contact } = setup();
    fireEvent.pointerDown(button, contact);
    fireEvent.pointerMove(button, { ...contact, clientX: 251, clientY: 280 });
    expect(layer.style.left).toBe("60%");
    expect(layer.style.top).toBe("45%");
    expect(change).not.toHaveBeenCalled();
    fireEvent.pointerUp(button, { ...contact, clientX: 271, clientY: 370 });
    expect(change.mock.calls).toEqual([["fire", 65, 60]]);
    expect(button.hasPointerCapture(7)).toBe(false);
  });

  it.each(["pointercancel", "lostpointercapture", "escape"])("discards the preview after %s", (ending) => {
    const { button, layer, change, contact } = setup();
    fireEvent.pointerDown(button, contact);
    fireEvent.pointerMove(button, { ...contact, clientX: 251 });
    expect(layer.style.left).toBe("60%");
    if (ending === "escape") fireEvent.keyDown(button, { key: "Escape" });
    else fireEvent(button, new PointerEvent(ending, { ...contact, bubbles: true }));
    fireEvent.pointerUp(button, { ...contact, clientX: 380 });
    expect(layer.style.left).toBe("50%");
    expect(change).not.toHaveBeenCalled();
  });

  it("cancels the gesture before Escape can close the containing modal", () => {
    const closeDialog = vi.fn();
    const modal = registerOverlay({ element: () => document.body, anchor: () => null, closeOnOutside: false, closeOnEscape: true, onClose: closeDialog });
    try {
      const { button, layer, change, contact } = setup();
      fireEvent.pointerDown(button, contact);
      fireEvent.pointerMove(button, { ...contact, clientX: 280 });
      fireEvent.keyDown(button, { key: "Escape" });
      expect(layer.style.left).toBe("50%");
      expect(change).not.toHaveBeenCalled();
      expect(closeDialog).not.toHaveBeenCalled();
      fireEvent.keyDown(button, { key: "Escape" });
      expect(closeDialog).toHaveBeenCalledTimes(1);
    } finally { modal.unregister(); }
  });

  it("does not commit a tap, slight jitter, secondary button, or an unrelated pointer", () => {
    const { button, change, select, contact } = setup();
    fireEvent.pointerDown(button, { ...contact, button: 2 });
    expect(select).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, contact);
    fireEvent.pointerMove(button, { ...contact, pointerId: 8, clientX: 340 });
    fireEvent.pointerUp(button, { ...contact, pointerId: 8, clientX: 340 });
    expect(button.hasPointerCapture(7)).toBe(true);
    fireEvent.pointerUp(button, { ...contact, clientX: 212 });
    expect(select).toHaveBeenCalledWith("fire");
    expect(change).not.toHaveBeenCalled();
  });

  it("supports fine and coarse keyboard nudging while leaving Tab and browser shortcuts alone", () => {
    const { button, change } = setup();
    expect(fireEvent.keyDown(button, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(button, { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(fireEvent.keyDown(button, { key: "ArrowLeft" })).toBe(false);
    fireEvent.keyDown(button, { key: "ArrowDown", shiftKey: true });
    expect(change.mock.calls).toEqual([["fire", 49, 50], ["fire", 50, 60]]);
  });

  it("does not add drag or keyboard handlers to a published story", () => {
    mount();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("🔥")).toHaveStyle({ left: "50%", top: "50%" });
  });
});
