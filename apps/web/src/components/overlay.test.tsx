import { AnchoredOverlay, ModalOverlay, overlayStackDepth } from "@blabber/ui/components/overlay";
import {
  computeOverlayPosition,
  getOverlayContainer,
  LAYERS,
  overlayZIndex,
} from "@blabber/ui/lib/overlay";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLanguage } from "@/lib/preferences";

import { ShareDialog } from "./share-dialog";

const rect = (top: number, left: number, width = 40, height = 40) => ({
  top,
  left,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

describe("computeOverlayPosition", () => {
  const viewport = { width: 1024, height: 768 };

  it("places below the anchor when it fits", () => {
    const pos = computeOverlayPosition({
      anchor: rect(100, 100),
      size: { width: 320, height: 400 },
      viewport,
      side: "bottom",
      align: "start",
    });
    expect(pos).toMatchObject({ side: "bottom", flipped: false, top: 146, left: 100 });
  });

  it("flips above near the viewport bottom (share button at feed end)", () => {
    const pos = computeOverlayPosition({
      anchor: rect(700, 980),
      size: { width: 320, height: 400 },
      viewport,
      side: "bottom",
      align: "end",
    });
    expect(pos.side).toBe("top");
    expect(pos.flipped).toBe(true);
    expect(pos.top).toBe(700 - 6 - 400);
    // Shifted left to keep 10px viewport padding.
    expect(pos.left).toBe(1024 - 10 - 320);
  });

  it("shifts horizontally at both edges with viewport padding", () => {
    const leftEdge = computeOverlayPosition({
      anchor: rect(100, 0),
      size: { width: 320, height: 200 },
      viewport,
      align: "center",
    });
    expect(leftEdge.left).toBe(10);
    const rightEdge = computeOverlayPosition({
      anchor: rect(100, 1000),
      size: { width: 320, height: 200 },
      viewport,
      align: "start",
    });
    expect(rightEdge.left).toBe(1024 - 10 - 320);
  });

  it("caps maxHeight to the roomier side when neither side fits", () => {
    const pos = computeOverlayPosition({
      anchor: rect(360, 100),
      size: { width: 320, height: 900 },
      viewport,
      side: "bottom",
    });
    // Below: 768-400-6-10=352; above: 360-6-10=344 -> stays below, capped.
    expect(pos.side).toBe("bottom");
    expect(pos.maxHeight).toBe(352);
    expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(768 - 10);
  });

  it("supports left/right sides with flipping", () => {
    const pos = computeOverlayPosition({
      anchor: rect(100, 950),
      size: { width: 300, height: 200 },
      viewport,
      side: "right",
    });
    expect(pos.side).toBe("left");
    expect(pos.left).toBe(950 - 6 - 300);
  });

  it("layer scale keeps popovers above modals and toasts above all", () => {
    expect(LAYERS.sticky).toBeLessThan(LAYERS.nav);
    expect(LAYERS.fullscreen).toBeLessThan(LAYERS.overlay);
    expect(LAYERS.overlay).toBeLessThan(LAYERS.popover);
    expect(LAYERS.popover).toBeLessThan(LAYERS.tooltip);
    expect(LAYERS.tooltip).toBeLessThan(LAYERS.toast);
    expect(overlayZIndex(2)).toBeGreaterThan(overlayZIndex(0));
  });
});

function mockPanelSize(width: number, height: number) {
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get: () => width,
  });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => height,
  });
}

afterEach(() => {
  // @ts-expect-error test cleanup of mocked getters
  delete HTMLElement.prototype.offsetWidth;
  // @ts-expect-error test cleanup of mocked getters
  delete HTMLElement.prototype.scrollHeight;
  Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
});

describe("AnchoredOverlay", () => {
  it("portals out of a containment card to body and flips/shifts into the viewport", () => {
    mockPanelSize(320, 400);
    render(
      <article data-testid="card" style={{ contentVisibility: "auto", opacity: 0.92 }}>
        <AnchoredOverlay
          open
          onClose={() => undefined}
          anchor={{ x: 1020, y: 700 }}
          side="bottom"
          align="end"
          role="dialog"
          aria-label="Share"
        >
          <button type="button" data-overlay-item="">
            Copy link
          </button>
        </AnchoredOverlay>
      </article>,
    );
    const panel = screen.getByRole("dialog", { name: "Share" });
    // Not inside the card: containment/stacking cannot clip or bury it.
    expect(screen.getByTestId("card").contains(panel)).toBe(false);
    expect(panel.parentElement).toBe(document.body);
    expect(panel.dataset.side).toBe("top");
    expect(panel.style.top).toBe("294px");
    expect(panel.style.left).toBe("694px");
    expect(panel.className).toContain("fixed");
  });

  it("Escape closes only the topmost nested overlay; outside press closes the rest", () => {
    function Harness() {
      const [parent, setParent] = useState(true);
      const [child, setChild] = useState(true);
      const childAnchor = useRef<HTMLButtonElement>(null);
      return (
        <>
          <AnchoredOverlay
            open={parent}
            onClose={() => setParent(false)}
            anchor={{ x: 100, y: 100 }}
            role="dialog"
            aria-label="Parent"
          >
            <button ref={childAnchor} type="button" data-overlay-item="">
              Open child
            </button>
          </AnchoredOverlay>
          <AnchoredOverlay
            open={child}
            onClose={() => setChild(false)}
            anchor={childAnchor}
            role="menu"
            aria-label="Child"
          >
            <button type="button" data-overlay-item="" role="menuitem">
              Item
            </button>
          </AnchoredOverlay>
        </>
      );
    }
    render(<Harness />);
    expect(overlayStackDepth()).toBe(2);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Child" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Parent" })).toBeTruthy();

    // Press inside the parent does not dismiss it.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Open child" }));
    expect(screen.getByRole("dialog", { name: "Parent" })).toBeTruthy();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog", { name: "Parent" })).toBeNull();
    expect(overlayStackDepth()).toBe(0);
  });

  it("autofocuses the first item, arrows cycle, Escape restores anchor focus", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      const anchor = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={anchor} type="button" onClick={() => setOpen(true)}>
            Share
          </button>
          <AnchoredOverlay
            open={open}
            onClose={() => setOpen(false)}
            anchor={anchor}
            role="menu"
            aria-label="Actions"
            autoFocus
          >
            <button type="button" data-overlay-item="" role="menuitem">
              One
            </button>
            <button type="button" data-overlay-item="" role="menuitem">
              Two
            </button>
          </AnchoredOverlay>
        </>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Share" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement?.textContent).toBe("One");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Two");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("One");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Actions" })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("portals into the native fullscreen element while fullscreen is active", () => {
    const fs = document.createElement("div");
    document.body.appendChild(fs);
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: fs });
    expect(getOverlayContainer()).toBe(fs);
    render(
      <AnchoredOverlay
        open
        onClose={() => undefined}
        anchor={{ x: 10, y: 10 }}
        role="dialog"
        aria-label="In fullscreen"
      >
        <span>panel</span>
      </AnchoredOverlay>,
    );
    expect(fs.contains(screen.getByRole("dialog", { name: "In fullscreen" }))).toBe(true);
    fs.remove();
  });
});

describe("ModalOverlay", () => {
  it("backdrop click and Escape close; panel click does not", () => {
    const onClose = vi.fn();
    render(
      <ModalOverlay open onClose={onClose} aria-label="Sheet" sheet>
        <button type="button" data-overlay-item="">
          Inside
        </button>
      </ModalOverlay>,
    );
    const panel = screen.getByRole("dialog", { name: "Sheet" });
    expect(panel.parentElement?.parentElement).toBe(document.body);
    fireEvent.click(screen.getByRole("button", { name: "Inside" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(panel.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("ShareDialog", () => {
  beforeEach(() => {
    setLanguage("en");
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  function renderShare(props: Partial<Parameters<typeof ShareDialog>[0]> = {}) {
    function Harness() {
      const anchor = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={anchor} type="button">
            Share trigger
          </button>
          <ShareDialog
            open
            onClose={() => undefined}
            heading="Share post"
            text="Hello & welcome"
            shareUrl="https://api.example.com/s/posts/p1?lang=en"
            postId="p1"
            embedUrl={(theme) => `https://api.example.com/embed/posts/p1?theme=${theme}`}
            anchorRef={anchor}
            {...props}
          />
        </>
      );
    }
    return render(<Harness />);
  }

  it("renders a compact anchored popover with correct share intents and no Discord instructions", () => {
    renderShare();
    const panel = screen.getByRole("dialog", { name: "Share post" });
    expect(panel.className).toContain("w-80");
    expect(panel.parentElement).toBe(document.body);
    expect(screen.queryByText(/Discord/)).toBeNull();

    const href = (name: string) =>
      screen.getByRole("link", { name: new RegExp(name) }).getAttribute("href") ?? "";
    expect(href("Facebook")).toContain(
      "facebook.com/sharer/sharer.php?u=https%3A%2F%2Fapi.example.com%2Fs%2Fposts%2Fp1",
    );
    expect(href("Telegram")).toContain("t.me/share/url?url=");
    expect(href("WhatsApp")).toContain("wa.me/?text=");
    expect(href("LinkedIn")).toContain("linkedin.com/sharing/share-offsite/?url=");
    expect(href("Email")).toContain("mailto:?subject=Hello%20%26%20welcome");
    expect(href("X")).toContain("twitter.com/intent/tweet");
  });

  it("keeps the share preview passive and uses the exact share URL once", () => {
    const url = "https://api.example.com/s/posts/p1?lang=en";
    renderShare({ text: " ", shareUrl: url });
    const panel = screen.getByRole("dialog", { name: "Share post" });
    const preview = panel.querySelector("[data-share-preview]");
    expect(preview).toBeInTheDocument();
    expect(preview).toHaveTextContent(url);
    expect(preview?.querySelector("[data-link-art]")).toHaveAttribute("aria-hidden", "true");
    expect(preview?.querySelector("img,iframe,video,embed,a")).toBeNull();
    expect(preview?.querySelector("[title]")).toHaveAttribute("title", url);
    expect(screen.getByRole("button", { name: /Embed on your website/ })).toBeVisible();
  });

  it("copy link gives feedback; clipboard failure shows a manual-copy field", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    renderShare();
    fireEvent.click(screen.getByRole("button", { name: /Copy link/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("https://api.example.com/s/posts/p1?lang=en"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Link copied"));

    writeText.mockRejectedValue(new Error("denied"));
    document.execCommand = vi.fn().mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: /Copy link/ }));
    await waitFor(() =>
      expect(screen.getByLabelText("Share link")).toHaveProperty(
        "value",
        "https://api.example.com/s/posts/p1?lang=en",
      ),
    );
  });

  it("non-public content shows the privacy note and hides embed", () => {
    renderShare({ isPublic: false, shareUrl: "https://app.example.com/posts/p1" });
    expect(screen.getByRole("note").textContent).toMatch(/not public/);
    expect(screen.queryByRole("button", { name: /Embed on your website/ })).toBeNull();
  });

  it("embed section is collapsed until requested", () => {
    renderShare();
    expect(screen.queryByLabelText("Iframe")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Embed on your website/ }));
    expect((screen.getByLabelText("Iframe") as HTMLTextAreaElement).value).toContain(
      "https://api.example.com/embed/posts/p1?theme=auto",
    );
  });
});
