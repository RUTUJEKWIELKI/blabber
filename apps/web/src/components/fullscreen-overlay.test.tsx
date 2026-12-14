import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FullscreenToggleButton, useFullscreen } from "./fullscreen-overlay";

function Harness() {
  const fullscreen = useFullscreen();
  const [draft, setDraft] = useState("");
  return (
    <div ref={fullscreen.ref} data-testid="root" className={fullscreen.className}>
      <textarea aria-label="draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <FullscreenToggleButton
        isFullscreen={fullscreen.isFullscreen}
        onToggle={() => void fullscreen.toggle()}
        enterLabel="enter"
        exitLabel="exit"
      />
      <span data-testid="mode">{fullscreen.mode}</span>
    </div>
  );
}

function setFullscreenElement(element: Element | null) {
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => element,
  });
}

afterEach(() => {
  setFullscreenElement(null);
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

describe("useFullscreen", () => {
  it("falls back to a viewport overlay when native fullscreen is unavailable, keeping the draft", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(screen.getByLabelText("draft"), "szkic w grupie");
    await user.click(screen.getByRole("button", { name: "enter" }));

    expect(screen.getByTestId("mode")).toHaveTextContent("overlay");
    expect(screen.getByTestId("root").className).toContain("fixed");
    expect(screen.getByTestId("root").className).toContain("inset-0");
    expect(document.body.style.overflow).toBe("hidden");
    // Same node, same state: the draft survives entering fullscreen.
    expect(screen.getByLabelText("draft")).toHaveValue("szkic w grupie");

    await user.keyboard("{Escape}");
    expect(screen.getByTestId("mode")).toHaveTextContent("off");
    expect(document.body.style.overflow).toBe("");
    expect(screen.getByLabelText("draft")).toHaveValue("szkic w grupie");
    // Focus returns to the toggle that opened fullscreen.
    expect(screen.getByRole("button", { name: "enter" })).toHaveFocus();
  });

  it("stays in the overlay when requestFullscreen rejects", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    screen.getByTestId("root").requestFullscreen = vi.fn().mockRejectedValue(new Error("denied"));
    await user.click(screen.getByRole("button", { name: "enter" }));
    expect(screen.getByTestId("mode")).toHaveTextContent("overlay");
    await user.click(screen.getByRole("button", { name: "exit" }));
    expect(screen.getByTestId("mode")).toHaveTextContent("off");
  });

  it("syncs when the browser exits native fullscreen itself (Esc)", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const root = screen.getByTestId("root");
    root.requestFullscreen = vi.fn(async () => setFullscreenElement(root));
    document.exitFullscreen = vi.fn(async () => setFullscreenElement(null));

    await user.click(screen.getByRole("button", { name: "enter" }));
    expect(screen.getByTestId("mode")).toHaveTextContent("native");

    // Browser-side exit: no click, only the fullscreenchange event.
    act(() => {
      setFullscreenElement(null);
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(screen.getByTestId("mode")).toHaveTextContent("off");
    expect(screen.getByTestId("root").className).not.toContain("fixed");

    // The toggle works again afterwards (the old code stayed stuck).
    await user.click(screen.getByRole("button", { name: "enter" }));
    expect(screen.getByTestId("mode")).toHaveTextContent("native");
    await user.click(screen.getByRole("button", { name: "exit" }));
    act(() => document.dispatchEvent(new Event("fullscreenchange")));
    expect(screen.getByTestId("mode")).toHaveTextContent("off");
  });
});
