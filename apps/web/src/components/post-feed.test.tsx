import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, Link, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setCachedViewer } from "@/lib/viewer-cache";
import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";
import { reconcileFeed } from "./feed-reading";
import { DEFAULT_QUIET_PREFS, setQuietPrefs } from "./unique/quiet";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./extras/notes-bar", () => ({ NotesBar: () => null }));
vi.mock("./extras/stories-bar", () => ({ StoriesBar: () => null }));
vi.mock("./post-composer", () => ({ PostComposer: () => null }));
vi.mock("./post-card", () => ({
  PostCard: ({ post }: { post: { id: string; content?: string } }) => (
    <article data-post-card={post.id} tabIndex={-1}>
      <Link to="/posts/$postId" params={{ postId: post.id }}>{post.content ?? post.id}</Link>
    </article>
  ),
}));

function page(ids: string[], nextCursor: string | null = null) {
  return {
    items: ids.map((id, i) => ({ id, createdAt: new Date(i * 1000).toISOString() })),
    nextCursor,
  };
}

// Keep the real /home route, tRPC serialization and infinite-query state
// machine. Substitute only transport and unrelated chrome/card internals.
function renderHome(...pages: (ReturnType<typeof page> | "INTERNAL_SERVER_ERROR" | "FORBIDDEN")[]) {
  const calls: { sort: string; following: boolean; cursor?: string }[] = [];
  const checks: string[] = [];
  const badge = { count: 0 };
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    const input = JSON.parse(searchParams.get("input") ?? "{}");
    const results = pathname.split("/").at(-1)!.split(",").map((method, i) => {
      if (method === "post.list") {
        calls.push(input[i]);
        const data = pages.shift() ?? page([]);
        if (typeof data === "string") {
          return { error: { message: "Unavailable", code: -32603, data: { code: data } } };
        }
        return { result: { data } };
      }
      if (method === "post.byId") {
        return { result: { data: { post: { id: input[i].id, content: "Detail", author: { name: "Writer" }, replyCount: 0 }, replies: [] } } };
      }
      if (method === "post.newSince") {
        checks.push(input[i].since);
        return { result: { data: badge } };
      }
      return { result: { data: [] } };
    });
    return Response.json(results);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/home"] }),
    context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { calls, checks, badge, router, queryClient, user: userEvent.setup() };
}

async function refreshFeed(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "More…" }));
  await user.click(await screen.findByRole("menuitem", { name: "Refresh" }));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("home feed", () => {
  it("opts into small-creator discovery from Home without changing Following", async () => {
    const { user, calls } = renderHome(page(["baseline"]), page(["new-voice"]), page(["chronological"]));
    await screen.findByText("baseline");
    expect(calls[0]?.sort).toBe("recommended");
    await user.click(screen.getByRole("button", { name: "Filter posts" }));
    await user.click(screen.getByRole("combobox", { name: "Sort posts" }));
    await user.click(screen.getByRole("option", { name: "New voices" }));
    await screen.findByText("new-voice");
    expect(calls.at(-1)?.sort).toBe("discovery");
    expect(screen.getByText("Make room for smaller creators who post about your interests.")).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Following" }));
    await screen.findByText("chronological");
    expect(calls.at(-1)).toMatchObject({ following: true, sort: "latest" });
    await user.click(screen.getByRole("button", { name: "Filter posts" }));
    await user.click(screen.getByRole("combobox", { name: "Sort posts" }));
    expect(screen.queryByRole("option", { name: "New voices" })).toBeNull();
  });

  it("uses the newest timestamp in a ranked page and keeps Following chronological by default", async () => {
    const { user, calls, checks } = renderHome(page(["popular", "newest"]), page(["top"]), page(["friend"]));
    await screen.findByText("popular");
    expect(calls[0]).toMatchObject({ sort: "recommended", following: false });
    await waitFor(() => expect(checks).toEqual(["1970-01-01T00:00:01.000Z"]));
    await user.click(screen.getByRole("button", { name: "Filter posts" }));
    const sort = screen.getByRole("combobox", { name: "Sort posts" });
    expect(sort).toHaveTextContent("Recommended");
    await user.click(sort);
    await user.click(await screen.findByRole("option", { name: "Top" }));
    await screen.findByText("top");
    expect(calls[1]).toMatchObject({ sort: "top", following: false });
    expect(checks).toHaveLength(1);
    await user.click(screen.getByRole("tab", { name: "Following" }));
    await screen.findByText("friend");
    expect(calls[2]).toMatchObject({ sort: "latest", following: true });
    await user.click(screen.getByRole("button", { name: "Filter posts" }));
    await user.click(screen.getByRole("combobox", { name: "Sort posts" }));
    expect(await screen.findByRole("option", { name: "Latest" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Recommended" })).not.toBeInTheDocument();
  });

  it("aligns the selected tab, controls and request with Quiet Mode", async () => {
    setQuietPrefs({ ...DEFAULT_QUIET_PREFS, quietEnabled: true });
    const { user, calls } = renderHome(page(["quiet"]));
    await screen.findByText("quiet");
    expect(calls[0]).toMatchObject({ sort: "latest", following: true });
    expect(screen.getByRole("tab", { name: "For you" })).toBeDisabled();
    expect(screen.getByRole("tab", { name: "Following" })).toHaveAttribute("aria-selected", "true");
    await user.click(screen.getByRole("button", { name: "Filter posts" }));
    expect(screen.queryByRole("combobox", { name: "Sort posts" })).not.toBeInTheDocument();
  });

  it("continues after an empty window, retries only a failed cursor and deduplicates overlaps", async () => {
    const { user, calls } = renderHome(
      page([], "a"), page(["one", "two"], "b"), "INTERNAL_SERVER_ERROR", page(["two", "three"], "b"),
    );
    await user.click(await screen.findByRole("button", { name: "Load more posts" }));
    const first = await screen.findByText("one");
    await user.click(screen.getByRole("button", { name: "Load more posts" }));
    await screen.findByRole("alert");
    expect(first).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("three");
    expect(screen.getAllByRole("article").map((el) => el.textContent)).toEqual(["one", "two", "three"]);
    expect(calls.map((call) => call.cursor ?? null)).toEqual([null, "a", "b", "b"]);
    expect(screen.queryByRole("button", { name: "Load more posts" })).not.toBeInTheDocument();
  });

  it("preserves cards for temporary refresh failures, but hides them if access is denied", async () => {
    const { user } = renderHome(page(["original"]), "INTERNAL_SERVER_ERROR", page(["updated"]), "FORBIDDEN");
    const original = await screen.findByText("original");
    await refreshFeed(user);
    await screen.findByRole("alert");
    expect(original).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("updated");
    await refreshFeed(user);
    await screen.findByRole("alert");
    expect(screen.queryByText("updated")).not.toBeInTheDocument();
  });

  it.each(["history", "home link"])("restores the opened post at its offset after %s with fresh, authorized bodies", async back => {
    let scroll = 400;
    let absolute = 580;
    vi.spyOn(window, "scrollY", "get").mockImplementation(() => scroll);
    vi.spyOn(window, "scrollTo").mockImplementation((opts) => {
      if (typeof opts === "object") scroll = (opts as ScrollToOptions).top ?? 0;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, this.dataset.postCard === "target" ? absolute - scroll : 70, 300, 120);
    });
    const updated = page(["target", "first"]);
    const revised = { ...updated, items: updated.items.map(p => ({ ...p, content: p.id + " edited" })) };
    const { user, router, queryClient } = renderHome(page(["first", "removed", "target"]), revised);
    const target = await screen.findByText("target");
    scroll = 400;
    await user.click(target);
    await screen.findByText("Detail");
    const home = await screen.findByRole("link", { name: "Back to Home" });
    absolute = 740;
    scroll = 0;
    if (back === "history") await act(async () => { router.history.back(); });
    else await user.click(home);
    await screen.findByText("target edited");
    expect(screen.getAllByRole("article").map(el => el.textContent)).toEqual(["first edited", "target edited"]);
    expect(scroll).toBe(560);
    expect(screen.getByText("target edited").closest("article")).toHaveFocus();
    const snapshot = queryClient.getQueryData(["home-reading", "reader", "for-you-recommended-all-normal"]);
    expect(snapshot).toMatchObject({ position: { id: "target", offset: 180 } });
    expect(JSON.stringify(snapshot)).not.toContain("edited");
  });

  it("restores the chosen stream after navigating away, but not its cached body if revalidation fails", async () => {
    const { user, calls } = renderHome(page(["recommended"]), page(["top"]), "INTERNAL_SERVER_ERROR", page(["current"]));
    await screen.findByText("recommended");
    await user.click(screen.getByRole("button", { name: "Filter posts" }));
    await user.click(screen.getByRole("combobox", { name: "Sort posts" }));
    await user.click(await screen.findByRole("option", { name: "Top" }));
    await user.click(await screen.findByText("top"));
    await screen.findByText("Detail");
    await user.click(await screen.findByRole("link", { name: "Back to Home" }));
    await screen.findByRole("alert");
    expect(calls.at(-1)).toMatchObject({ sort: "top", following: false });
    expect(screen.queryByText("top")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("current");
  });

  it("does not scroll or insert rows on a new-post signal or failed refresh; click accepts fresh order", async () => {
    const scroll = vi.spyOn(window, "scrollTo");
    const { user, badge, calls } = renderHome(page(["a", "b"]), "INTERNAL_SERVER_ERROR", page(["b", "a", "c"]));
    badge.count = 1;
    const notice = await screen.findByRole("button", { name: /1 new post/ });
    scroll.mockClear();
    expect(notice.parentElement).toHaveClass("sticky", "h-0");
    expect(calls).toHaveLength(1);
    expect(screen.getAllByRole("article").map(el => el.textContent)).toEqual(["a", "b"]);
    await user.click(notice);
    await screen.findByRole("alert");
    expect(scroll).not.toHaveBeenCalled();
    await refreshFeed(user);
    await screen.findByText("c");
    expect(screen.getAllByRole("article").map(el => el.textContent)).toEqual(["b", "a", "c"]);
  });

  it("keeps automatic arrivals out of the list until the new-post button succeeds", async () => {
    const scroll = vi.spyOn(window, "scrollTo");
    const incoming = page(["b", "a", "c"]);
    const { user, queryClient } = renderHome(page(["a", "b"]), incoming, incoming);
    await screen.findByText("a");
    scroll.mockClear();
    await act(async () => { await queryClient.invalidateQueries(trpc.post.list.infiniteQueryFilter()); });
    const notice = await screen.findByRole("button", { name: /1 new post/ });
    expect(screen.queryByText("c")).not.toBeInTheDocument();
    expect(scroll).not.toHaveBeenCalled();
    await user.click(notice);
    await screen.findByText("c");
    expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: "instant" });
    expect(screen.getAllByRole("article").map(el => el.textContent)).toEqual(["b", "a", "c"]);
  });

  it("separates reading state by stream and clears it with the viewer", async () => {
    const { user, queryClient } = renderHome(page(["only-recommended"]), page(["only-following"]), "FORBIDDEN");
    await screen.findByText("only-recommended");
    await user.click(screen.getByRole("tab", { name: "Following" }));
    await screen.findByText("only-following");
    await user.click(screen.getByRole("tab", { name: "For you" }));
    await screen.findByRole("alert");
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    const entries = queryClient.getQueriesData({ queryKey: ["home-reading", "reader"] });
    expect(entries).toHaveLength(2);
    expect(entries.map(([, value]) => value)).toMatchObject([
      { sequence: { ids: ["only-recommended"] } }, { sequence: { ids: ["only-following"] } },
    ]);
    await act(async () => { setCachedViewer(queryClient, null); });
    expect(queryClient.getQueriesData({ queryKey: ["home-reading"] })).toHaveLength(0);
  });

  it("never applies a ranked sequence to chronological responses or hides the reader's own new post", () => {
    const first = { id: "one", createdAt: "1" };
    const second = { id: "two", createdAt: "2" };
    const mine = { id: "own", author: { id: "reader" }, createdAt: "3" };
    const fresh = [mine, second, first];
    const previous = { ids: ["one", "two"], since: "2" };
    expect(reconcileFeed(fresh, previous, "reader", false, true, "3").posts).toEqual(fresh);
    expect(reconcileFeed(fresh, previous, "reader", true, true, "3").posts).toEqual([mine, first, second]);
  });
});
