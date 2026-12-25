import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExternalLinks } from "./external-link";

const api = vi.hoisted(() => ({ readPage: vi.fn() }));
vi.mock("@/utils/trpc", () => ({
  trpcClient: { social: { readPage: { mutate: api.readPage } } },
}));
vi.mock("@/lib/i18n", () => ({
  useI18n: () => ({ language: "en", t: (key: string) => ({
    "reader.title": "Open external link?",
    "reader.private": "Private reader",
    "reader.info": "The site sees the server IP.",
    "reader.snapshot": "Static preview",
    "reader.textOnly": "Preview unavailable. Showing text and links.",
    "reader.direct": "Open in new tab",
    "reader.warning": "A direct connection exposes your IP to the site.",
    "reader.error": "Page unavailable. No direct connection was made.",
    "reader.back": "Back",
    "common.close": "Close",
    "common.cancel": "Cancel",
    "common.loading": "Loading",
  } as Record<string, string>)[key] ?? key }),
}));

function open(href = "https://example.test/articles/latest?item=4#notes") {
  render(<><ExternalLinks /><a href={href}>Fixture story</a></>);
  fireEvent.click(screen.getByRole("link", { name: "Fixture story" }));
  return screen.getByRole("dialog", { name: "Open external link?" });
}

describe("external link cards and isolated reader", () => {
  beforeEach(() => { api.readPage.mockReset(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("shows a recognizable destination with local artwork and never fetches on opening", () => {
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    const dialog = open();
    expect(within(dialog).getByText("example.test")).toBeVisible();
    expect(dialog).toHaveTextContent("https://example.test/articles/latest?item=4#notes");
    expect(dialog.querySelector("[data-link-art]")).toBeInTheDocument();
    expect(dialog.querySelector("img,iframe,video,embed")).toBeNull();
    expect(api.readPage).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
  });

  it("loads the isolated reader only on explicit click, then falls back to passive text", async () => {
    let finish!: (value: unknown) => void;
    api.readPage.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const dialog = open();
    const reader = within(dialog).getByRole("button", { name: "Private reader" });
    fireEvent.click(reader);
    expect(within(dialog).getByRole("status")).toHaveTextContent("Loading example.test");
    expect(reader).toBeDisabled();
    expect(api.readPage).toHaveBeenCalledTimes(1);
    expect(api.readPage).toHaveBeenCalledWith(
      { url: "https://example.test/articles/latest?item=4" },
      { signal: expect.any(AbortSignal) },
    );
    await act(async () => finish({
      title: "A fixture document",
      image: null,
      blocks: [{ kind: "p", text: "Passive article text" }, { kind: "p", text: "Unsafe label", href: "javascript:alert(1)" }],
    }));
    expect(await screen.findByRole("heading", { name: "A fixture document" })).toBeVisible();
    expect(screen.getByText("Preview unavailable. Showing text and links.")).toBeVisible();
    expect(screen.getByText("Unsafe label")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Unsafe label/ })).toBeNull();
    expect(dialog.querySelector("img,iframe")).toBeNull();
  });

  it("shows a passive JPEG snapshot and recovers to text if its decoding fails", async () => {
    api.readPage.mockResolvedValue({
      title: "Snapshot article",
      image: "/9j/AAAA",
      blocks: [{ kind: "p", text: "Still readable" }],
    });
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Private reader" }));
    const image = await screen.findByRole("img", { name: "Snapshot article" });
    expect(image).toHaveAttribute("src", "data:image/jpeg;base64,/9j/AAAA");
    fireEvent.error(image);
    expect(screen.getByText("Preview unavailable. Showing text and links.")).toBeVisible();
    expect(screen.getByText("Still readable")).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("does not navigate on reader errors, and direct navigation requires another explicit choice", async () => {
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    api.readPage.mockRejectedValue(new Error("Fixture transport failure"));
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Private reader" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Page unavailable. No direct connection was made.");
    expect(opened).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Open in new tab" }));
    expect(opened).toHaveBeenCalledWith("https://example.test/articles/latest?item=4#notes", "_blank", "noopener,noreferrer");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("aborts pending reader work when dismissed and resets on reopening", () => {
    api.readPage.mockImplementation((_input: unknown, { signal }: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    const dialog = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Private reader" }));
    const signal = api.readPage.mock.calls[0]![1].signal as AbortSignal;
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(signal.aborted).toBe(true);
    fireEvent.click(screen.getByRole("link", { name: "Fixture story" }));
    expect(screen.getByRole("button", { name: "Private reader" })).toBeEnabled();
  });

  it("shows the destination but never enables the private reader for HTTP", () => {
    const dialog = open("http://example.test/path");
    expect(dialog).toHaveTextContent("http://example.test/path");
    expect(within(dialog).getByRole("button", { name: "Private reader" })).toBeDisabled();
    expect(api.readPage).not.toHaveBeenCalled();
  });
});
