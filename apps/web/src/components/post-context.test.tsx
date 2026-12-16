import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));

function card(id: string, name: string, parentId: string | null) {
  return {
    id, parentId, content: "Published by " + name,
    author: { id: name, name, username: name, image: null },
    createdAt: new Date().toISOString(), likeCount: 0, likedByMe: false, replyCount: parentId ? 0 : 1,
    repostCount: 0, repostedByMe: false, editedAt: null, scheduledAt: null, pinnedAt: null,
    imageUrl: null, imageAlt: null, linkUrl: null, linkTitle: null, linkDescription: null,
    linkImage: null, quotedPost: null, poll: null, bookmarkedByMe: false, quoteCount: 0,
    bookmarkNote: null, bookmarkCollectionId: null, hashtags: [], viewCount: 1,
    social: null, parentAuthorId: null, isBestReply: false, isAskReply: false,
  };
}

// Keep the real route, card, menu, composer, cache and tRPC serializer.
function openReply(deny = false, askOwner?: string) {
  const parent = card("root", "Alex", null);
  const post = {
    ...card("direct", "Sam", parent.id), repostCount: 1, repostedByMe: true,
    isAskReply: !!askOwner, parentAuthorId: askOwner ?? null,
  };
  if (askOwner) { parent.author.id = askOwner; parent.content = "#Ask What helps?"; }
  const helpful: { postId: string; replyId: string | null }[] = [];
  const views: string[] = [];
  let muted = false;
  const muteIntents: { threadKey: string; muted: boolean }[] = [];
  let release!: () => void;
  const responseGate = new Promise<void>(resolve => { release = resolve; });
  const intents: { id: string; reposted: boolean }[] = [];
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  if (deny) {
    cache.setQueryData(trpc.post.byId.queryKey({ id: post.id }), { post, parent, replies: [] });
  }
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    const input = JSON.parse(String(options.body || searchParams.get("input") || "{}"));
    const results = pathname.split("/").at(-1)!.split(",").map((method, i) => {
      if (method === "post.byId") {
        views.push(input[i].id);
        if (deny) return { error: { message: "Unavailable", code: -32004, data: { code: "NOT_FOUND" } } };
        return { result: { data: input[i].id === post.id
          ? { post, parent, replies: [] } : { post: parent, parent: null, replies: [post] } } };
      }
      if (method === "beta5.notifThreadState") return { result: { data: { muted } } };
      if (method === "beta5.notifMuteThread") {
        muteIntents.push(input[i]);
        muted = input[i].muted;
        return { result: { data: { threadKey: parent.id, muted } } };
      }
      if (method === "social.pinBestReply") {
        helpful.push(input[i]);
        post.isBestReply = input[i].replyId === post.id;
        return { result: { data: { meta: { bestReplyId: input[i].replyId } } } };
      }
      if (method === "post.toggleRepost") {
        intents.push(input[i]);
        post.repostedByMe = input[i].reposted;
        post.repostCount = Number(input[i].reposted);
        return { result: { data: { reposted: post.repostedByMe, repostCount: post.repostCount } } };
      }
      return { result: { data: [] } };
    });
    if (deny) await responseGate;
    return Response.json(results);
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/posts/direct"] }),
    context: { queryClient: cache, trpc },
  });
  render(<QueryClientProvider client={cache}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, user: userEvent.setup(), views, intents, release, muteIntents, helpful };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("reply deep links", () => {
  it("focuses the selected reply, links back to the full thread, and never offers a nested reply", async () => {
    const { router, user, views } = openReply();
    const heading = await screen.findByRole("heading", { name: "Highlighted reply" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getAllByRole("article").map(card => card.getAttribute("data-post-card"))).toEqual(["root", "direct"]);
    expect(screen.queryByRole("textbox", { name: "Write a reply" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Reply in the discussion" })).toHaveAttribute("href", "/posts/root");
    await user.click(screen.getByRole("link", { name: "View full discussion" }));
    expect(await screen.findByPlaceholderText("Reply to Alex")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/posts/root");
    await user.click(screen.getByRole("link", { name: "View post by Sam" }));
    await screen.findByRole("heading", { name: "Highlighted reply" });
    expect(views).toEqual(["direct", "root", "direct"]);
  });

  it("rechecks a fresh-looking cached target before opening it", async () => {
    const { views, release } = openReply(true);
    await waitFor(() => expect(views).toEqual(["direct"]));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    release();
    await screen.findByRole("alert");
    expect(views).toEqual(["direct"]);
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByText("Published by Alex")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mute thread" })).not.toBeInTheDocument();
  });

  it("can mute from a selected reply and unmute from its parent without refetching the cards", async () => {
    const { user, muteIntents, views } = openReply();
    await user.click(await screen.findByRole("button", { name: "Mute thread" }));
    await screen.findByRole("button", { name: "Unmute thread" });
    await user.click(screen.getByRole("link", { name: "View full discussion" }));
    await screen.findByPlaceholderText("Reply to Alex");
    const undo = await screen.findByRole("button", { name: "Unmute thread" });
    await waitFor(() => expect(undo).toBeEnabled());
    await user.click(undo);
    await screen.findByRole("button", { name: "Mute thread" });
    expect(muteIntents).toEqual([{ threadKey: "direct", muted: true }, { threadKey: "root", muted: false }]);
    expect(views).toEqual(["direct", "root"]);
  });

  it("names the undo action and sends an explicit false intent", async () => {
    const { user, intents } = openReply();
    const article = await screen.findByRole("article", { name: "Sam" });
    await user.click(within(article).getByRole("button", { name: "Undo repost" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Undo repost" }));
    await waitFor(() => expect(intents).toEqual([{ id: "direct", reposted: false }]));
    expect(await within(article).findByRole("button", { name: "Repost" })).toHaveAttribute("aria-pressed", "false");
  });
});

describe("Ask reply actions", () => {
  it("allows only the question owner to mark a direct answer helpful and remove the mark", async () => {
    const { user, helpful } = openReply(false, "reader");
    await user.click(await screen.findByRole("button", { name: "Mark helpful and resolve" }));
    const undo = await screen.findByRole("button", { name: "Remove helpful mark" });
    expect(screen.getByText("Helpful answer")).toBeInTheDocument();
    await waitFor(() => expect(undo).toBeEnabled());
    await user.click(undo);
    await screen.findByRole("button", { name: "Mark helpful and resolve" });
    expect(helpful).toEqual([{ postId: "root", replyId: "direct" }, { postId: "root", replyId: null }]);
  });

  it("does not offer answer selection to a visitor", async () => {
    openReply(false, "visitor");
    await screen.findByRole("article", { name: "Sam" });
    expect(screen.queryByRole("button", { name: "Mark helpful and resolve" })).not.toBeInTheDocument();
  });
});
