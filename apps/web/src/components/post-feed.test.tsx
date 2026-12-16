import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";
import { DEFAULT_QUIET_PREFS, setQuietPrefs } from "./unique/quiet";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./extras/notes-bar", () => ({ NotesBar: () => null }));
vi.mock("./extras/stories-bar", () => ({ StoriesBar: () => null }));
vi.mock("./post-composer", () => ({ PostComposer: () => null }));
vi.mock("./post-card", () => ({
  PostCard: ({ post }: { post: { id: string } }) => <article>{post.id}</article>,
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
      if (method === "post.newSince") {
        checks.push(input[i].since);
        return { result: { data: { count: 0 } } };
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
  return { calls, checks, user: userEvent.setup() };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("home feed", () => {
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
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByRole("alert");
    expect(original).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("updated");
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("updated")).not.toBeInTheDocument();
  });
});
