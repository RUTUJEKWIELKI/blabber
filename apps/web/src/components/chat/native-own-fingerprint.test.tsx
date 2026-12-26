import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { nativeDmOfflineCopy } from "@/lib/i18n/native-dm-offline";
import { setCachedViewer } from "@/lib/viewer-cache";
import { NativeOwnFingerprint } from "./native-own-fingerprint";

const owner = "fixture_owner";
const fingerprint = "A".repeat(43);
const field = () => screen.getByRole("textbox", { name: "Your device fingerprint" }) as HTMLInputElement;
const clickCopy = () => fireEvent.click(screen.getByRole("button", { name: "Copy fingerprint" }));
function mount(fp = fingerprint) {
  const cache = new QueryClient();
  setCachedViewer(cache, owner);
  const component = (value: string) => <QueryClientProvider client={cache}><NativeOwnFingerprint ownerId={owner} fingerprint={value} explainExchange/></QueryClientProvider>;
  const view = render(component(fp));
  return { cache, replace: (value: string) => view.rerender(component(value)) };
}
const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
function setClipboard(value: unknown) { Object.defineProperty(navigator, "clipboard", { configurable: true, value }); }
afterEach(() => {
  if (original) Object.defineProperty(navigator, "clipboard", original);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("sharing only this browser's public fingerprint", () => {
  it("writes the exact public value only after an explicit click, with no clipboard read", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined), readText = vi.fn();
    setClipboard({ writeText, readText });
    mount();
    expect(field()).toHaveValue(fingerprint);
    expect(field()).toHaveAttribute("readonly");
    expect(field()).toHaveAccessibleDescription(/trusted channel outside Incommon/);
    expect(writeText).not.toHaveBeenCalled();
    clickCopy();
    expect(await screen.findByText("Fingerprint copied.")).toBeVisible();
    expect(writeText.mock.calls).toEqual([[fingerprint]]);
    expect(readText).not.toHaveBeenCalled();
  });

  it.each(["denied", "unavailable"])("supports manual copying when clipboard access is %s", async (mode) => {
    setClipboard(mode === "denied" ? { writeText: vi.fn().mockRejectedValue(new Error()) } : undefined);
    mount(); clickCopy();
    expect(await screen.findByText("Copy the fingerprint manually from the field.")).toBeVisible();
    expect(screen.queryByText("Fingerprint copied.")).not.toBeInTheDocument();
    expect(field()).toHaveFocus();
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, fingerprint.length]);
  });

  it("does not act on a different fingerprint or owner after a clipboard request settles", async () => {
    let finish!: () => void;
    setClipboard({ writeText: () => new Promise<void>(resolve => { finish = resolve; }) });
    const view = mount(); clickCopy();
    view.replace("B".repeat(43));
    await act(async () => finish());
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(field()).toHaveValue("B".repeat(43));
    clickCopy();
    act(() => setCachedViewer(view.cache, "other"));
    await act(async () => finish());
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("never displays or copies malformed values", () => {
    const writeText = vi.fn();
    setClipboard({ writeText });
    mount("not a public fingerprint");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
  });

  it("has the trust, delivery and clipboard instructions in every supported language", () => {
    const en = nativeDmOfflineCopy("en");
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for (const language of SUPPORTED_LANGUAGES) {
      const copy = nativeDmOfflineCopy(language);
      expect(Object.keys(copy)).toEqual(Object.keys(en));
      expect(Object.values(copy).every(s => s.trim().length > 0)).toBe(true);
      if (language !== "en") {
        expect(copy.exchange).not.toBe(en.exchange);
        expect(copy.delivery).not.toBe(en.delivery);
      }
    }
  });
});
