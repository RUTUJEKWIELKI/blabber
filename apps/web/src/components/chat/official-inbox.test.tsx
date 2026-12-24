import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { officialInboxCopy, officialReadOnly } from "@/lib/i18n/official-inbox";
import { trpc } from "@/utils/trpc";
import { routeTree } from "@/routeTree.gen";

const auth = vi.hoisted(() => ({ signedIn: true }));
const session = () => auth.signedIn ? { user: { id: "reader", name: "Reader", username: "reader" } } : null;
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: session(), isPending: false }) },
  getSessionCached: async () => ({ data: session() }),
}));
// The global public site banner subscribes independently, even on signed-out routes.
vi.mock("@/components/admin/announcement-banner", () => ({ AnnouncementBanner: () => null }));
vi.mock("@/lib/server-url", () => ({ getServerOrigin: () => "https://api.example.test" }));
vi.mock("@/components/social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/beta7/chrome", () => ({ Beta7Chrome: () => null }));

const ordinary = {
  id: "ordinary-id", type: "dm", unreadCount: 0, lastMessage: null, lastMessageAt: null, myRole: "member", folder: "Friends",
  participants: [{ id: "other", name: "incommon", username: "other", image: "/icon.svg" }],
};
const officialName = officialInboxCopy.en[0];
function mount(path = "/messages", notices: unknown[] = [], options: { failOnce?: boolean; listError?: boolean } = {}) {
  localStorage.setItem("incommon:language", "en");
  const calls: { method: string; input: unknown; verb: string }[] = [];
  let fail = options.failOnce === true;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const methods = url.pathname.split("/").at(-1)?.split(",") ?? [];
    const payload = JSON.parse(url.searchParams.get("input") ?? (typeof init?.body === "string" ? init.body : "{}"));
    return Response.json(methods.map((method, index) => {
      calls.push({ method, input: payload[index], verb: init?.method ?? "GET" });
      if (method === "admin.listActiveAnnouncements" && fail || method === "chat.listConversations" && options.listError) {
        fail = false;
        return { error: { message: "Unavailable", code: -32603, data: { code: "INTERNAL_SERVER_ERROR" } } };
      }
      switch (method) {
        case "admin.listActiveAnnouncements": return { result: { data: notices } };
        case "chat.listConversations": return { result: { data: { items: [ordinary] } } };
        case "chat.listRequests":
        case "chat.searchMessages":
        case "account.botTokenIncidents": return { result: { data: { items: [] } } };
        case "groupInvitations.list": return { result: { data: [] } };
        default: return { result: { data: null } };
      }
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, calls, user: userEvent.setup() };
}
afterEach(() => {
  auth.signedIn = true;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("official conversation", () => {
  it("opens a normal inbox row on its own route without synthesizing a DM, unread or presence", async () => {
    const { user, calls, router } = mount();
    const row = await screen.findByRole("link", { name: officialName });
    expect(row).toHaveAttribute("href", "/messages/incommon");
    expect(row).not.toHaveAttribute("aria-expanded");
    expect(row.closest("li")).not.toHaveTextContent(/unread|online/i);
    const ordinaryRow = await screen.findByRole("link", { name: "incommon" });
    expect(ordinaryRow).toHaveAttribute("href", "/messages/ordinary-id");
    expect(ordinaryRow.querySelector(".lucide-shield-check")).toBeNull();
    expect(calls.some(c => c.method === "admin.listActiveAnnouncements")).toBe(false);

    await user.click(row);
    const thread = await screen.findByRole("region", { name: officialName });
    expect(router.state.location.pathname).toBe("/messages/incommon");
    expect(within(thread).getByText(/never ask for your password/)).toBeVisible();
    expect(within(thread).getByRole("link", { name: "Changelog" })).toHaveAttribute("href", "/changelog");
    expect(screen.getByText("Read-only conversation")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("link", { name: officialName })).toHaveAttribute("aria-current", "page");
    await waitFor(() => expect(calls.some(c => c.method === "admin.listActiveAnnouncements")).toBe(true));
    expect(calls.filter(c => c.method.startsWith("chat.") && c.method !== "chat.listConversations")).toEqual([]);
    expect(calls.some(c => c.verb === "POST")).toBe(false);
    await user.click(screen.getByRole("link", { name: "Back to the conversation list" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/messages"));
    expect(screen.queryByRole("region", { name: officialName })).toBeNull();
  });

  it("keeps all conversation creation and join actions reachable from one menu", async () => {
    const { user, calls } = mount();
    const create = await screen.findByRole("button", { name: "Create" });
    for (const name of ["New group", "New channel"]) {
      await user.click(create);
      await user.click(await screen.findByRole("menuitem", { name }));
      const dialog = await screen.findByRole("dialog", { name });
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    }
    await user.click(create);
    await user.click(await screen.findByRole("menuitem", { name: /invite code/i }));
    expect(await screen.findByRole("textbox", { name: "Invite code" })).toBeVisible();
    expect(calls.some(c => c.verb === "POST")).toBe(false);
  });

  it("finds the system by @name and only includes it in the All folder, never Unread or Requests", async () => {
    const { user } = mount();
    const find = () => screen.queryByRole("link", { name: officialName });
    const input = await screen.findByRole("searchbox");
    await user.type(input, "unrelated");
    expect(find()).toBeNull();
    await user.clear(input);
    await user.type(input, "@incommon");
    expect(find()).not.toBeNull();
    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Unread" }));
    expect(find()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Unread" }));
    const folders = screen.getByRole("button", { name: "Conversation folders" });
    if (folders.getAttribute("aria-expanded") !== "true") await user.click(folders);
    for (const name of ["Archived", "Requests", "Friends"]) {
      await user.click(screen.getByRole("button", { name }));
      expect(find()).toBeNull();
    }
    await user.click(screen.getByRole("button", { name: "All" }));
    expect(find()).not.toBeNull();
  });

  it("renders active notices in timeline order as plain text and skips malformed items", async () => {
    mount("/messages/incommon", [
      { id: "new", title: "Later notice", body: "<strong>News</strong> https://example.com", createdAt: "2026-03-20T13:00:00Z" },
      { id: "old", title: "Earlier notice", body: "Service news", createdAt: "2026-03-19T13:00:00Z" },
      null, { id: "junk", title: "Ignored", body: "Not a date", createdAt: "invalid" },
    ]);
    const thread = await screen.findByRole("region", { name: officialName });
    const rows = await within(thread).findAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole("heading", { name: "Earlier notice" })).toBeVisible();
    expect(rows[1]).toHaveTextContent("<strong>News</strong> https://example.com");
    expect(rows[1]!.querySelector("a,strong")).toBeNull();
  });

  it("keeps the welcome on failure and retries safely", async () => {
    const { user } = mount("/messages/incommon", [{ id: "n2", title: "Recovered", body: "Service news", createdAt: "2026-03-20T13:00:00Z" }], { failOnce: true });
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText(/never ask for your password/)).toBeVisible();
    await user.click(retry);
    expect(await screen.findByRole("heading", { name: "Recovered" })).toBeVisible();
  });

  it("can open official updates even if the personal conversation list is unavailable", async () => {
    const { user } = mount("/messages", [], { listError: true });
    await screen.findByRole("alert");
    await user.click(screen.getByRole("link", { name: officialName }));
    expect(await screen.findByRole("region", { name: officialName })).toBeVisible();
  });

  it("requires a session when opening a direct link", async () => {
    auth.signedIn = false;
    const { router, calls } = mount("/messages/incommon");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(calls.some(c => c.method === "admin.listActiveAnnouncements")).toBe(false);
    expect(router.state.location.search).toMatchObject({ returnTo: "/messages/incommon" });
  });

  it("ships official and read-only labels in every supported language", () => {
    expect(Object.keys(officialInboxCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    expect(Object.keys(officialReadOnly).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    for (const locale of SUPPORTED_LANGUAGES) {
      expect(officialInboxCopy[locale][0]).toContain("incommon");
      expect(officialInboxCopy[locale][1].trim().length).toBeGreaterThan(15);
      expect(officialReadOnly[locale].trim().length).toBeGreaterThan(1);
    }
  });
});
