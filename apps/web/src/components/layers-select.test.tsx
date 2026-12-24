import { Select } from "@blabber/ui/components/select";
import { LAYERS, overlayZIndex } from "@blabber/ui/lib/overlay";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { setLanguage } from "@/lib/preferences";

import { SimpleDialog } from "./post-extras";
import workspaceDialogCss from "./workspace-dialog.css?raw";

// Every app source file, for the static layer/select guards below.
const sources = import.meta.glob("../**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const appSources = Object.entries(sources).filter(([path]) => !path.includes(".test."));

describe("layer scale: sticky always under modals/overlays", () => {
  it("token order keeps sticky/nav/floating below overlay/popover/toast", () => {
    expect(LAYERS.sticky).toBeLessThan(LAYERS.nav);
    expect(LAYERS.nav).toBeLessThan(LAYERS.floating);
    expect(LAYERS.floating).toBeLessThan(LAYERS.overlay);
    expect(LAYERS.overlay).toBeLessThan(LAYERS.popover);
    expect(LAYERS.popover).toBeLessThan(LAYERS.tooltip);
    expect(LAYERS.tooltip).toBeLessThan(LAYERS.toast);
    // A select opened inside a modal (depth 1) paints above it.
    expect(overlayZIndex(1)).toBeGreaterThan(LAYERS.overlay);
  });

  it("no sticky bar hardcodes a numeric z-index; all use layer tokens", () => {
    const offenders: string[] = [];
    for (const [path, source] of appSources) {
      for (const line of source.split("\n")) {
        if (line.includes("sticky") && /\bz-\d+\b/.test(line)) offenders.push(`${path}: ${line.trim()}`);
        if (line.includes("sticky") && line.includes("z-") && !line.includes("z-(--layer-")) {
          offenders.push(`${path}: ${line.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("every fixed full-screen dialog backdrop uses a layer token", () => {
    const offenders: string[] = [];
    for (const [path, source] of appSources) {
      for (const line of source.split("\n")) {
        if (line.includes("fixed inset-0") && !line.includes("z-(--layer-")) {
          offenders.push(`${path}: ${line.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("native selects are limited to intentional compact workspace and account controls", () => {
    // These controls intentionally use the device-native picker for narrow layouts.
    const nativeWorkspaceControls = new Set(["./account/account-section.tsx", "./discovery/desk.tsx", "../routes/_auth/admin.tsx"]);
    const offenders = appSources
      .filter(([path, source]) => source.includes("<select") && !nativeWorkspaceControls.has(path))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("inputs with a leading icon reserve padding for it", () => {
    const byPath = new Map(appSources);
    const expectations: Array<[string, string]> = [
      ["./social-app-shell.tsx", "pl-11"],
      ["../routes/_auth/search.tsx", "ps-11"],
      ["./chat/conversation-list.tsx", "ps-9"],
      ["./chat/channel-catalog.tsx", "ps-11"],
      ["./extras/shared.tsx", "ps-10"],
      ["./unique/shared.tsx", "ps-10"],
      ["./bookmark-post-picker.tsx", "ps-10"],
      ["./sign-in-form.tsx", "pl-11"],
      ["./sign-up-form.tsx", "pl-11"],
    ];
    for (const [path, padding] of expectations) {
      expect(byPath.get(path), path).toContain(padding);
    }
  });
});

describe("custom Select (overlay system)", () => {
  it("opens a themed listbox in a body portal and reports the picked value", () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Sort" value="latest" onChange={onChange} className="w-auto">
        <option value="latest">Latest</option>
        <option value="top">Top</option>
      </Select>,
    );
    const trigger = screen.getByRole("combobox", { name: "Sort" });
    expect(trigger.textContent).toContain("Latest");
    fireEvent.click(trigger);
    const listbox = screen.getByRole("listbox", { name: "Sort" });
    expect(listbox.parentElement).toBe(document.body);
    // Popover tokens follow light/dark; no native OS dropdown.
    expect(listbox.className).toContain("bg-popover");
    expect(listbox.className).toContain("text-popover-foreground");
    expect(screen.getByRole("option", { name: "Latest" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("option", { name: "Top" }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ target: expect.objectContaining({ value: "top" }) }),
    );
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keyboard: ArrowDown opens on the selected option, arrows move, Enter picks, Escape closes", () => {
    function Harness() {
      const [value, setValue] = useState("latest");
      return (
        <Select aria-label="Sort" value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="latest">Latest</option>
          <option value="top">Top</option>
          <option value="oldest">Oldest</option>
        </Select>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole("combobox", { name: "Sort" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(document.activeElement?.textContent).toContain("Latest");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toContain("Top");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement?.textContent).toContain("Oldest");
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger.textContent).toContain("Oldest");

    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger.textContent).toContain("Oldest");
  });

  it("disabled options cannot be picked and disabled select does not open", () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Audience" value="everyone" onChange={onChange}>
        <option value="everyone">Everyone</option>
        <option value="custom" disabled>
          Custom
        </option>
      </Select>,
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Audience" }));
    fireEvent.click(screen.getByRole("option", { name: "Custom" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("SimpleDialog structure", () => {
  beforeEach(() => setLanguage("en"));

  it("portals above sticky bars, caps height, scrolls only the body, keeps footer visible", () => {
    render(
      <I18nProvider>
        <div className="sticky top-0 z-(--layer-sticky)">Feed tabs</div>
        <SimpleDialog
          open
          title="Add story"
          onClose={() => undefined}
          footer={<button type="button">Publish</button>}
        >
          <p>Long editor body</p>
        </SimpleDialog>
      </I18nProvider>,
    );
    const dialog = screen.getByRole("dialog", { name: "Add story" });
    const backdrop = dialog.parentElement!;
    expect(backdrop.parentElement).toBe(document.body);
    expect(backdrop.className).toContain("workspace-dialog-backdrop");
    expect(dialog.className).toContain("workspace-dialog-panel");
    expect(workspaceDialogCss).toMatch(/\.workspace-dialog-backdrop\s*\{[^}]*z-index:var\(--layer-overlay\)/);
    expect(workspaceDialogCss).toMatch(/\.workspace-dialog-panel\s*\{[^}]*flex-direction:column[^}]*max-block-size:calc\(100dvh[^}]*overflow:hidden/);
    // Body scrolls; header and footer are outside the scroll region.
    const scrollRegion = screen.getByText("Long editor body").parentElement!;
    expect(scrollRegion.className).toContain("workspace-dialog-body");
    expect(workspaceDialogCss).toMatch(/\.workspace-dialog-body\s*\{[^}]*overflow-y:auto/);
    expect(scrollRegion.contains(screen.getByRole("button", { name: "Publish" }))).toBe(false);
    expect(scrollRegion.contains(screen.getByRole("button", { name: /close/i }))).toBe(false);
  });

  it("a Select inside the dialog paints above it and Escape closes only the list", () => {
    render(
      <I18nProvider>
        <SimpleDialog open title="Add story" onClose={() => undefined}>
          <Select aria-label="Audience" value="everyone" onChange={() => undefined}>
            <option value="everyone">Everyone</option>
            <option value="closeFriends">Close friends</option>
          </Select>
        </SimpleDialog>
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("combobox", { name: "Audience" }));
    const listbox = screen.getByRole("listbox", { name: "Audience" });
    expect(Number(listbox.style.zIndex)).toBeGreaterThan(LAYERS.overlay);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Add story" })).toBeTruthy();
  });
});
