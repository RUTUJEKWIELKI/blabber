import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setFeedTab, syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";
import { DEFAULT_QUIET_PREFS, setQuietPrefs } from "./unique/quiet";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./extras/notes-bar", () => ({ NotesBar: () => null }));
vi.mock("./extras/stories-bar", () => ({ StoriesBar: () => null }));
vi.mock("./post-composer", () => ({ PostComposer: () => null }));
vi.mock("./post-card", () => ({ PostCard: () => <article /> }));

const trigger = () => screen.queryByRole("button", { name: "Preview people and topics" });
const empty = "Your following feed is quiet";

function home(mode: "empty" | "cursor" | "error" | "post" | "slow" | "no-suggestions" = "empty") {
  const calls: string[] = [];
  let denied = false;
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    const methods = pathname.split("/").at(-1)!.split(",");
    if (mode === "slow" && methods.includes("post.list")) await waiting;
    return Response.json(methods.map(method => {
      if (method.startsWith("post.") || method.startsWith("user.")) calls.push(method);
      if (method === "unique.setPrefs") {
        calls.push(`quiet:${JSON.stringify(JSON.parse(String(init?.body))[0])}`);
        return { result: { data: DEFAULT_QUIET_PREFS } };
      }
      if ((method === "post.list" && mode === "error") || (method === "user.suggestions" && denied)) {
        return { error: { message: "Unavailable", code: -32003, data: { code: "FORBIDDEN" } } };
      }
      if (method === "post.list") {
        return { result: { data: {
          items: mode === "post" ? [{ id: "existing", createdAt: new Date(0).toISOString() }] : [],
          nextCursor: mode === "cursor" ? "more" : null,
        } } };
      }
      if (mode !== "no-suggestions" && method === "user.suggestions") {
        return { result: { data: [{ id: "lee", name: "Lee", isSelf: false, isFollowing: false }] } };
      }
      if (mode !== "no-suggestions" && method === "post.trendingHashtags") {
        return { result: { data: [{ tag: "music", count: 5 }, { tag: "one", count: 1 }] } };
      }
      return { result: { data: [] } };
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/home"] }), context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { calls, user: userEvent.setup(), finish, deny: (value: boolean) => { denied = value; } };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
  setFeedTab("following");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("Following starter", () => {
  it("only requests starter content when opened and keeps recommendations separate from the feed", async () => {
    const { user, calls, finish } = home("slow");
    await screen.findByRole("tab", { name: "Following", selected: true });
    expect(trigger()).toBeNull();
    expect(screen.queryByText(empty)).toBeNull();
    finish();
    await screen.findByText(empty);
    expect(calls).toEqual(["post.list"]);
    const disclosure = trigger()!;
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    disclosure.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("link", { name: "Lee" })).toHaveAttribute("href", "/users/lee");
    expect(screen.getByRole("link", { name: "#music" })).toHaveAttribute("href", "/tags/music");
    expect(screen.queryByText("#one")).toBeNull();
    expect(screen.getByRole("button", { name: "Follow Lee" })).toBeEnabled();
    expect(screen.queryByRole("article")).toBeNull();
    expect(calls.sort()).toEqual(["post.list", "post.trendingHashtags", "user.suggestions"]);
    await user.click(disclosure);
    expect(screen.queryByText("Lee")).toBeNull();
  });

  it("discards cached suggestions when the fresh permission check fails, then supports retry", async () => {
    const { user, deny } = home();
    await screen.findByText(empty);
    await user.click(trigger()!);
    await screen.findByText("Lee");
    await user.click(trigger()!);
    deny(true);
    await user.click(trigger()!);
    await screen.findByRole("alert");
    expect(screen.queryByText("Lee")).toBeNull();
    expect(screen.queryByText("#music")).toBeNull();
    deny(false);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Lee")).toBeVisible();
  });

  it("shows a real empty result rather than inventing recommendations", async () => {
    const { user } = home("no-suggestions");
    await screen.findByText(empty);
    await user.click(trigger()!);
    await screen.findByText(/No suggestions right now/);
    expect(screen.queryByRole("article")).toBeNull();
  });

  it.each(["cursor", "error", "post"] as const)("does not mistake %s for an empty feed", async mode => {
    const { calls } = home(mode);
    if (mode === "cursor") await screen.findByRole("button", { name: "Load more posts" });
    if (mode === "error") await screen.findByRole("alert");
    if (mode === "post") await screen.findByRole("article");
    expect(trigger()).toBeNull();
    expect(calls).not.toContain("user.suggestions");
  });

  it("stays out of Quiet Mode, including when chronological recommendations are allowed", async () => {
    setQuietPrefs({ ...DEFAULT_QUIET_PREFS, quietEnabled: true, quietNoRecommendations: false });
    home();
    await screen.findByText(empty);
    expect(trigger()).toBeNull();
  });

  it("can turn off manual Quiet Mode without changing its other preferences", async () => {
    setQuietPrefs({ ...DEFAULT_QUIET_PREFS, quietEnabled: true });
    const { user, calls } = home();
    await user.click(await screen.findByRole("button", { name: "Turn off Quiet Mode" }));
    await waitFor(() => expect(screen.queryByText("Quiet Mode is active.")).toBeNull());
    expect(calls).toContain('quiet:{"quietEnabled":false}');
  });

  it("links to the schedule instead of silently turning off a scheduled window", async () => {
    setQuietPrefs({ ...DEFAULT_QUIET_PREFS, quietStartMin: 0, quietEndMin: 0 });
    home();
    const link = await screen.findByRole("link", { name: /schedule/i });
    expect(link).toHaveAttribute("href", "/settings?section=discovery#quiet-mode");
    expect(screen.queryByRole("button", { name: "Turn off Quiet Mode" })).toBeNull();
  });

  it("stays out of filtered Following and For You", async () => {
    const { user, calls } = home();
    await screen.findByText(empty);
    expect(trigger()).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Filter posts" }));
    await user.click(screen.getByRole("combobox", { name: "Filter posts" }));
    await user.click(await screen.findByRole("option", { name: "With image" }));
    await waitFor(() => expect(calls.filter(method => method === "post.list")).toHaveLength(2));
    await screen.findByText(empty);
    expect(trigger()).toBeNull();
    await user.click(screen.getByRole("tab", { name: "For you" }));
    await waitFor(() => expect(calls.filter(method => method === "post.list")).toHaveLength(3));
    expect(trigger()).toBeNull();
  });
});
