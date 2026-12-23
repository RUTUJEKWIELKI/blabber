import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const events = vi.hoisted(() => ({ send: (_event: { type: string }) => {} }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./chat/chat-api", async (original) => ({
  ...await original<typeof import("./chat/chat-api")>(),
  useChatEvents: (handler: typeof events.send) => { events.send = handler; },
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./beta5/notification-center", () => ({ NotificationCenter: () => null }));

const now = new Date().toISOString();
function like(id: string, actorId: string, read = false) {
  return {
    id, type: "LIKE",
    actor: { id: actorId, name: actorId, username: actorId, image: null },
    post: { id: "post", content: "Topic", parentId: null as string | null },
    readAt: read ? now : null, createdAt: now, groupCount: 1,
  };
}

// Exercise route navigation, query pagination, mutation batching and
// invalidation with tRPC transport replaced by synthetic authorized pages.
function renderInbox(pages: ReturnType<typeof like>[][], failAt = -1) {
  const batches: string[][] = [];
  let allReads = 0;
  let loads = 0;
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    const input = JSON.parse(String(options.body ?? searchParams.get("input") ?? "{}"));
    const results = pathname.split("/").at(-1)!.split(",").map((method, i) => {
      if (method === "notification.list") {
        loads++;
        const offset = Number(input[i].cursor ?? 0);
        const items = pages[offset]!.filter(item => (!input[i].type || item.type === input[i].type) &&
          (!input[i].unreadOnly || !item.readAt));
        const nextCursor = pages[offset + 1] ? String(offset + 1) : null;
        return { result: { data: { items, nextCursor } } };
      }
      if (method === "notification.unreadCount") {
        return { result: { data: { count: pages.flat().filter(row => !row.readAt).length } } };
      }
      if (method === "notification.markRead") {
        const { id, alsoLikeIds = [] } = input[i];
        const ids = [id, ...alsoLikeIds];
        batches.push(ids);
        if (batches.length === failAt) {
          return { error: { message: "Unavailable", code: -32603, data: { code: "INTERNAL_SERVER_ERROR" } } };
        }
        for (const row of pages.flat()) if (ids.includes(row.id)) row.readAt = now;
        return { result: { data: { id } } };
      }
      if (method === "notification.markAllRead") {
        allReads++;
        for (const row of pages.flat()) row.readAt = now;
        return { result: { data: { updated: 1 } } };
      }
      return { result: { data: [] } };
    });
    return Response.json(results);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(["unrelated"], true);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/notifications"] }),
    context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { batches, allReads: () => allReads, loads: () => loads, queryClient, user: userEvent.setup() };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("notification inbox", () => {
  it("labels local calendar days and keeps the full instant available on each activity", async () => {
    const recent = { ...like("a", "Ada"), type: "FOLLOW", createdAt: "2026-03-19T13:00:00.000Z" };
    const previous = { ...like("b", "Ben"), type: "REPLY", createdAt: "2026-03-16T13:00:00.000Z" };
    renderInbox([[recent, previous]]);
    const format = new Intl.DateTimeFormat("en", { dateStyle: "long" });
    for (const row of [recent, previous]) {
      const heading = await screen.findByRole("heading", { name: format.format(new Date(row.createdAt)) });
      const time = heading.closest("section")?.querySelector("time");
      expect(time).toHaveAttribute("datetime", row.createdAt);
      expect(time?.title).toBeTruthy();
    }
  });

  it("keeps secondary notification actions in a keyboard-accessible menu on phones", async () => {
    const original = window.matchMedia.bind(window);
    const media = vi.spyOn(window, "matchMedia").mockImplementation(query => {
      const match = original(query);
      if (query === "(width < 40rem)") Object.defineProperty(match, "matches", { value: true });
      return match;
    });
    try {
      const { user, batches } = renderInbox([[like("a", "Ada")]]);
      const trigger = await screen.findByRole("button", { name: "More options" });
      expect(screen.queryByRole("button", { name: "Mark as read" })).not.toBeInTheDocument();
      trigger.focus();
      await user.keyboard("{ArrowDown}");
      expect(await screen.findByRole("menuitem", { name: "Message Ada" })).toBeVisible();
      await user.click(screen.getByRole("menuitem", { name: "Mark as read" }));
      await waitFor(() => expect(batches).toEqual([["a"]]));
    } finally { media.mockRestore(); }
  });

  it("counts unique people across pages and marks only the loaded unread members", async () => {
    const pages = [
      [like("a", "Ada", true)],
      [like("b", "Ben"), like("c", "Ben"), like("d", "Dia")],
      [like("e", "Eve")],
    ];
    const { batches, user, queryClient } = renderInbox(pages);
    await user.click(await screen.findByRole("button", { name: "Load more notifications" }));
    expect(await screen.findByText(/and 2 others liked your post/)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Mark as read" }));
    await waitFor(() => expect(batches).toEqual([["b", "c", "d"]]));
    await waitFor(() => expect(screen.queryByText("(unread)")).not.toBeInTheDocument());
    expect(pages[2]![0]!.readAt).toBeNull();
    expect(queryClient.getQueryState(["unrelated"])?.isInvalidated).toBe(false);
  });

  it("enables mark all for unread rows outside the loaded page and opens a reply directly", async () => {
    const reply = { ...like("a", "Ada", true), type: "REPLY", post: { id: "reply", parentId: "root", content: "Reply" } };
    const { user, allReads } = renderInbox([[reply], [like("b", "Ben")]]);
    expect(await screen.findByRole("link", { name: "Open post" })).toHaveAttribute("href", "/posts/reply");
    await user.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(allReads()).toBe(1));
    expect(await screen.findByRole("button", { name: "Mark all as read" })).toBeDisabled();
  });

  it("filters unread notifications across pages and combines that filter with the mobile type select", async () => {
    const reply = { ...like("b", "Ben"), type: "REPLY" };
    const { user, batches } = renderInbox([[like("a", "Ada", true)], [reply]]);
    await screen.findByText("Ada");
    const unread = screen.getByRole("checkbox", { name: "Unread only" });
    await user.click(unread);
    expect(await screen.findByText("Nothing unread")).toBeInTheDocument();
    expect(screen.queryByText("Ada")).not.toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Filter notifications" }));
    await user.click(screen.getByRole("option", { name: "Replies" }));
    await user.click(await screen.findByRole("button", { name: "Load more notifications" }));
    expect(await screen.findByText("Ben")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mark as read" }));
    await waitFor(() => expect(batches).toEqual([["b"]]));
    await waitFor(() => expect(screen.queryByText("Ben")).not.toBeInTheDocument());
  });

  it("reconciles partial failures before retrying only still-unread IDs", async () => {
    const rows = Array.from({ length: 51 }, (_, n) => like(String(n), "Ada"));
    const { user, batches, loads } = renderInbox([rows.slice(0, 20), rows.slice(20, 40), rows.slice(40)], 2);
    await user.click(await screen.findByRole("button", { name: "Load more notifications" }));
    await user.click(await screen.findByRole("button", { name: "Load more notifications" }));
    await waitFor(() => expect(screen.queryByText("Load more notifications")).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Mark as read" }));
    await waitFor(() => expect(loads()).toBe(6));
    expect(batches.map(batch => batch.length)).toEqual([50, 1]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark as read" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Mark as read" }));
    await waitFor(() => expect(batches[2]).toEqual(["50"]));
    await waitFor(() => expect(screen.queryByText("(unread)")).not.toBeInTheDocument());
  });

  it("coalesces repeated notification events instead of refetching for every changed row", async () => {
    const items = [like("a", "Ada")];
    const { loads } = renderInbox([items]);
    await screen.findByText("Ada");
    items[0]!.readAt = now;
    act(() => {
      for (let n = 0; n < 20; n++) events.send({ type: "notifications-changed" });
    });
    await waitFor(() => expect(screen.queryByText("(unread)")).not.toBeInTheDocument());
    expect(loads()).toBe(2);
  });

  it("refreshes visible rows after reconnect and removes no-longer-authorized items", async () => {
    const items = [like("a", "Ada")];
    renderInbox([items]);
    await screen.findByText("Ada");
    items.splice(0);
    act(() => events.send({ type: "resync" }));
    await waitFor(() => expect(screen.queryByText("Ada")).not.toBeInTheDocument());
  });
});
