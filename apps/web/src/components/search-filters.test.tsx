import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./post-card", () => ({
  PostCard: ({ post }: { post: { id: string } }) => <article>{post.id}</article>,
}));

// Exercise the real route, URL parser, form controls, query serialization and PostFeed.
function renderSearch(path: string, failFirstTrending = false) {
  const calls: { method: string; args: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    const input = JSON.parse(searchParams.get("input") ?? "{}");
    const results = pathname.split("/").at(-1)!.split(",").map((method, i) => {
      calls.push({ method, args: input[i] });
      if (method === "post.trendingHashtags" && failFirstTrending) {
        failFirstTrending = false;
        return { error: { message: "Unavailable", code: -32603, data: { code: "INTERNAL_SERVER_ERROR" } } };
      }
      if (method === "post.list") {
        return { result: { data: { items: [{ id: "post-result" }], nextCursor: null } } };
      }
      if (method === "beta5.searchAll") {
        return { result: { data: {
          communities: [], channels: [], events: [], media: [], hashtags: [], didYouMean: [], suggestions: [],
        } } };
      }
      return { result: { data: [] } };
    });
    return Response.json(results);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient, trpc },
  });
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, user, requests: (method: string) => calls.filter(call => call.method === method).map(call => call.args) };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("shareable search", () => {
  it("uses one mobile result picker, preserves the query, and restores the previous scope on Back", async () => {
    const original = window.matchMedia.bind(window);
    const media = vi.spyOn(window, "matchMedia").mockImplementation(query => {
      const match = original(query);
      if (query === "(width < 40rem)") Object.defineProperty(match, "matches", { value: true });
      return match;
    });
    try {
      const { router, user } = renderSearch("/search?q=studio&tab=people");
      const picker = await screen.findByRole("combobox", { name: "Search results" });
      expect(picker).toHaveTextContent("People");
      expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
      await user.click(picker);
      await user.click(screen.getByRole("option", { name: "Media" }));
      await waitFor(() => expect(router.state.location.search).toMatchObject({ q: "studio", tab: "media" }));
      expect(picker).toHaveFocus();
      act(() => router.history.back());
      await waitFor(() => expect(picker).toHaveTextContent("People"));
    } finally { media.mockRestore(); }
  });

  it("distinguishes a failed trend lookup from an empty week and can retry it", async () => {
    const { user, requests } = renderSearch("/search", true);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load this");
    expect(screen.queryByText(/no hashtags in the last 7 days/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/no hashtags in the last 7 days/i)).toBeInTheDocument();
    expect(requests("post.trendingHashtags")).toHaveLength(2);
  });

  it("opens a post filter without a text query and shares only the validated search state", async () => {
    const { requests, user } = renderSearch("/search?author=Alice&topic=lodz&from=2026-03-01&to=2026-03-02&sort=top&media=true&ignored=drop");
    await screen.findByText("post-result");
    expect(screen.getByLabelText("Author (@username)")).toHaveValue("alice");
    expect(screen.getByLabelText("Topic (#hashtag)")).toHaveValue("lodz");
    expect(requests("post.list")).toMatchObject([{
      author: "alice", hashtag: "lodz", from: "2026-03-01T00:00:00.000Z", to: "2026-03-02T23:59:59.999Z",
      mediaFilter: "image", sort: "top",
    }]);
    expect(requests("user.search")).toEqual([]);
    expect(requests("beta5.searchAll")).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    const copied = new URL(await navigator.clipboard.readText());
    expect(copied.pathname).toBe("/search");
    expect(copied.searchParams.get("author")).toBe("alice");
    expect(copied.searchParams.get("ignored")).toBeNull();
    cleanup();
    const reopened = renderSearch(copied.pathname + copied.search);
    await screen.findByText("post-result");
    expect(reopened.requests("post.list")).toEqual(requests("post.list"));
  });

  it("applies author, date, image and topic together; Back restores the people tab and exact handle", async () => {
    const { user, requests, router } = renderSearch("/search?q=%40Alice&tab=people");
    await waitFor(() => expect(requests("user.search")).toMatchObject([{ query: "@Alice" }]));
    expect(requests("post.list")).toEqual([]);
    await user.click(screen.getByRole("tab", { name: "Posts" }));
    await screen.findByText("post-result");
    await user.click(screen.getByText("Post filters"));
    await user.type(screen.getByLabelText("Author (@username)"), "@ALICE");
    await user.type(screen.getByLabelText("Topic (#hashtag)"), "#Łódź");
    fireEvent.change(screen.getByLabelText("From date (UTC)"), { target: { value: "2026-04-04" } });
    await user.click(screen.getByLabelText("Media only"));
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => expect(requests("post.list").at(-1)).toMatchObject({
      query: "@Alice", author: "alice", hashtag: "Łódź", from: "2026-04-04T00:00:00.000Z", mediaFilter: "image",
    }));
    expect(router.state.location.search).toMatchObject({ q: "@Alice", author: "alice", topic: "Łódź", tab: "posts", media: true });
    act(() => router.history.back());
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("author"));
    act(() => router.history.back());
    await waitFor(() => expect(screen.getByRole("tab", { name: "People" })).toHaveAttribute("aria-selected", "true"));
    expect(screen.queryByText("post-result")).not.toBeInTheDocument();
  });

  it("never fetches posts for a reversed date range and ignores unscoped history", async () => {
    localStorage.setItem("incommon:recent-searches", JSON.stringify(["unowned"]));
    localStorage.setItem("incommon:recent-searches:other", JSON.stringify(["other-query"]));
    localStorage.setItem("incommon:recent-searches:reader", JSON.stringify(["my-query"]));
    const { user, requests } = renderSearch("/search?from=2026-05-01&to=2026-04-01");
    await screen.findByRole("alert");
    expect(requests("post.list")).toEqual([]);
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    await screen.findByText("my-query");
    expect(screen.queryByText("unowned")).not.toBeInTheDocument();
    expect(screen.queryByText("other-query")).not.toBeInTheDocument();
  });

  it("commits debounced text to the URL and sends the same UTC date range to event search", async () => {
    const { user, requests, router } = renderSearch("/search");
    const input = await screen.findByRole("searchbox");
    await user.type(input, "Cafe");
    await waitFor(() => expect(router.state.location.search).toMatchObject({ q: "Cafe" }));
    await user.click(screen.getByRole("tab", { name: "Events" }));
    await user.click(await screen.findByText("Date range"));
    fireEvent.change(screen.getByLabelText("To date (UTC)"), { target: { value: "2026-04-01" } });
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => expect(requests("beta5.searchAll").at(-1)).toMatchObject({
      query: "Cafe", kind: "events", to: "2026-04-01T23:59:59.999Z",
    }));
  });
});
