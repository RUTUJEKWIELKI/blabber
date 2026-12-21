import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider, SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { privateTokenNoticeCopy } from "@/lib/i18n/private-token-notices";
import { setCachedViewer } from "@/lib/viewer-cache";
import { PrivateTokenNotices, safeIncidentReference } from "./private-token-notices";

const { readIncidents } = vi.hoisted(() => ({ readIncidents: vi.fn() }));
vi.mock("@/utils/trpc", () => ({
  trpc: { account: { botTokenIncidents: { queryOptions: (input: { userId: string }) => ({
    queryKey: ["botTokenIncidents", input],
    queryFn: () => readIncidents(input),
  }) } } },
}));

const incident = {
  id: "notice-1", kind: "oauth", source: "github",
  reference: "commit:39fb07bb8fec6f9e82109147138c5764c8dd2123", createdAt: "2026-03-19T13:00:00Z",
};

function mount(userId = "owner-a", viewerId: string | null = userId, language = "en") {
  localStorage.setItem("incommon:language", language);
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setCachedViewer(cache, viewerId);
  const renderFor = (id: string) => (
    <QueryClientProvider client={cache}><I18nProvider><PrivateTokenNotices key={id} userId={id} /></I18nProvider></QueryClientProvider>
  );
  const view = render(renderFor(userId));
  return {
    changeSession: (id: string | null) => act(() => setCachedViewer(cache, id)),
    changeRoute: (id: string) => view.rerender(renderFor(id)),
  };
}

afterEach(() => {
  readIncidents.mockReset();
  localStorage.clear();
  focusManager.setFocused(undefined);
});

describe("private bot token notices", () => {
  it("binds the request to the active owner and discloses only safe incident details on demand", async () => {
    readIncidents.mockResolvedValue({ items: [incident] });
    mount();
    const toggle = await screen.findByRole("button", { name: "Private bot security alerts" });
    expect(readIncidents).toHaveBeenCalledWith({ userId: "owner-a" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("OAuth access token")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    const panel = screen.getByRole("region", { name: "Private bot security alerts" });
    expect(within(panel).getByText(/revoked after a report/)).toBeVisible();
    expect(within(panel).getByRole("heading", { name: "OAuth access token" })).toBeVisible();
    expect(within(panel).getByText(/GitHub/)).toBeVisible();
    expect(within(panel).getByText(incident.reference)).toBeVisible();
    expect(within(panel).getAllByRole("link")).toHaveLength(1);
    expect(within(panel).getByRole("link", { name: "Developer settings" })).toHaveAttribute("href", "/developers");
  });

  it("neither reads nor displays data for a route identity that does not match the session", () => {
    mount("owner-a", "owner-b");
    expect(readIncidents).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("drops visible notices immediately on account switch and isolates the next owner's response", async () => {
    readIncidents.mockImplementation(({ userId }) => Promise.resolve({ items: userId === "owner-a" ? [incident] : [] }));
    const { changeSession, changeRoute } = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Private bot security alerts" }));
    expect(screen.getByText(incident.reference)).toBeVisible();

    changeSession("owner-b");
    expect(screen.queryByText(incident.reference)).toBeNull();
    changeRoute("owner-b");
    await vi.waitFor(() => expect(readIncidents).toHaveBeenCalledWith({ userId: "owner-b" }));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("finds a new incident when the user returns to the inbox", async () => {
    readIncidents.mockResolvedValueOnce({ items: [] }).mockResolvedValue({ items: [incident] });
    mount();
    await vi.waitFor(() => expect(readIncidents).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button")).toBeNull();
    act(() => focusManager.setFocused(false));
    act(() => focusManager.setFocused(true));
    expect(await screen.findByRole("button", { name: "Private bot security alerts" })).toBeVisible();
  });

  it("shows Polish UI and never displays an unexpected reference", async () => {
    readIncidents.mockResolvedValue({ items: [{ ...incident, source: "manual", reference: "ibot_" + "Z".repeat(43) }] });
    mount("owner-a", "owner-a", "pl");
    fireEvent.click(await screen.findByRole("button", { name: "Prywatne alerty bezpieczeństwa botów" }));
    expect(screen.getByRole("link", { name: "Ustawienia deweloperskie" })).toHaveAttribute("href", "/developers");
    expect(screen.getByText(/Zgłoszenie ręczne/)).toBeVisible();
    expect(screen.queryByText(/ibot_/)).toBeNull();
  });

  it("permits only server receipt references and covers all supported languages", () => {
    expect(safeIncidentReference(incident.reference)).toBe(incident.reference);
    expect(safeIncidentReference("alert:2591")).toBe("alert:2591");
    for (const value of [null, "alert:0", "alert:002", "alert:123456789012345", "alert:2591\n", "https://example.test/alert:2591", "commit:ABCDEF"]) {
      expect(safeIncidentReference(value)).toBeNull();
    }
    expect(Object.keys(privateTokenNoticeCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    for (const locale of SUPPORTED_LANGUAGES) {
      expect(privateTokenNoticeCopy[locale]).toHaveLength(7);
      expect(privateTokenNoticeCopy[locale].every(value => value.trim().length > 0)).toBe(true);
    }
  });
});
