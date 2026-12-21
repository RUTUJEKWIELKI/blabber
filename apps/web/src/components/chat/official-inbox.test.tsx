import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider, SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { officialInboxCopy } from "@/lib/i18n/official-inbox";
import { OfficialInbox } from "./official-inbox";

const { readActive } = vi.hoisted(() => ({ readActive: vi.fn() }));
vi.mock("@/utils/trpc", () => ({
  trpc: { admin: { listActiveAnnouncements: { queryOptions: () => ({
    queryKey: ["admin", "listActiveAnnouncements"], queryFn: readActive,
  }) } } },
}));

function mount() {
  localStorage.setItem("incommon:language", "en");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><I18nProvider><OfficialInbox /></I18nProvider></QueryClientProvider>);
  return screen.getByRole("button", { name: "Official updates from incommon" });
}

afterEach(() => {
  readActive.mockReset();
  localStorage.clear();
});

describe("official inbox", () => {
  it("does not fetch updates or imply an unread DM until the visitor chooses the channel", async () => {
    readActive.mockResolvedValue([]);
    const toggle = mount();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(readActive).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByRole("region", { name: "Official updates from incommon" });
    expect(within(panel).getByText(/never ask for your password/)).toBeVisible();
    expect(within(panel).getByRole("link", { name: "Changelog" })).toHaveAttribute("href", "/changelog");
    await vi.waitFor(() => expect(readActive).toHaveBeenCalledTimes(1));
    expect(within(panel).queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(panel).not.toBeVisible();
  });

  it("renders admin-authored copy as plain text with no destinations or reply UI taken from the body", async () => {
    readActive.mockResolvedValue([{ id: "n1", title: "Release notes", body: "<strong>Updates</strong> https://example.com", createdAt: "2026-03-19T13:00:00Z" }]);
    fireEvent.click(mount());
    const row = await screen.findByRole("listitem");
    expect(within(row).getByRole("heading", { name: "Release notes" })).toBeVisible();
    expect(row).toHaveTextContent("<strong>Updates</strong> https://example.com");
    expect(within(row).queryByRole("link")).toBeNull();
    expect(row.querySelector("strong")).toBeNull();
  });

  it("omits malformed notices rather than rendering arbitrary data as official copy", async () => {
    readActive.mockResolvedValue([null, { title: "Not an announcement", body: { text: "Malformed" } }]);
    fireEvent.click(mount());
    await vi.waitFor(() => expect(readActive).toHaveBeenCalledOnce());
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByText(/never ask for your password/)).toBeVisible();
  });

  it("retains the welcome on a connection failure and lets the visitor retry", async () => {
    readActive.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([{ id: "n2", title: "Recovered", body: "Service news", createdAt: "2026-03-20T13:00:00Z" }]);
    fireEvent.click(mount());
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText(/never ask for your password/)).toBeVisible();
    fireEvent.click(retry);
    expect(await screen.findByRole("heading", { name: "Recovered" })).toBeVisible();
    expect(readActive).toHaveBeenCalledTimes(2);
  });

  it("ships a localized channel title and welcome for every supported language", () => {
    expect(Object.keys(officialInboxCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    for (const locale of SUPPORTED_LANGUAGES) {
      expect(officialInboxCopy[locale][0]).toContain("incommon");
      expect(officialInboxCopy[locale][1].trim().length).toBeGreaterThan(15);
    }
  });
});
