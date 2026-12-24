import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import type { FeedPost } from "./post-card";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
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
function openReply(deny = false, askOwner?: string, challenge?: {
  content: string; linkUrl?: string; linkTitle?: string; imageUrl?: string; imageAlt?: string;
  social?: { kind: string; title: string; gallery?: string[] };
  quotedPost?: (NonNullable<FeedPost["quotedPost"]> & { imageUrl: string | null; imageAlt: string | null }) | null;
}) {
  const parent = card("root", "Alex", null);
  const post = {
    ...card("direct", "Sam", parent.id), repostCount: 1, repostedByMe: true,
    isAskReply: !!askOwner, parentAuthorId: askOwner ?? null,
    ...challenge,
  };
  if (askOwner) { parent.author.id = askOwner; parent.content = "#Ask What helps?"; }
  const helpful: { postId: string; replyId: string | null }[] = [];
  const views: string[] = [];
  const writes: string[] = [];
  const like = Promise.withResolvers<boolean>();
  const bookmark = Promise.withResolvers<boolean>();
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
      if (method === "post.toggleLike" || method === "post.toggleBookmark") {
        writes.push(method);
        const isLike = method === "post.toggleLike";
        return (isLike ? like : bookmark).promise.then(ok => ok
          ? { result: { data: isLike ? { liked: true, likeCount: 7 } : { bookmarked: true } } }
          : { error: { message: "Unavailable", code: -32003, data: { code: "FORBIDDEN" } } });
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
    return Response.json(await Promise.all(results));
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/posts/direct"] }),
    context: { queryClient: cache, trpc },
  });
  render(<QueryClientProvider client={cache}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, user: userEvent.setup(), views, intents, release, muteIntents, helpful, cache, like, bookmark, writes };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("post action rail", () => {
  it("keeps five named actions together and moves non-action views and More outside the rail", async () => {
    openReply();
    const post = await screen.findByRole("article", { name: "Sam" });
    const rail = post.querySelector<HTMLElement>("[data-post-actions]")!;
    const actions = within(rail);
    expect(actions.getByRole("link", { name: "Reply in the discussion" })).toHaveAccessibleDescription("0 replies");
    expect(actions.getByRole("button", { name: "Like post by Sam" })).toHaveAccessibleDescription("0 likes");
    expect(actions.getByRole("button", { name: "Undo repost" })).toHaveAttribute("aria-pressed", "true");
    expect(actions.getByRole("button", { name: "Bookmark post" })).toBeVisible();
    expect(actions.getByRole("button", { name: "Share post" })).toBeVisible();
    expect(rail).not.toContainElement(within(post).getByRole("button", { name: "More post actions" }));
    expect(rail).not.toContainElement(within(post).getByTitle("1 view"));
  });

  it("keeps views and count descriptions out of Quiet mode without hiding actions", async () => {
    localStorage.setItem("incommon:quiet-prefs", JSON.stringify({ ownerId: "reader", prefs: { quietEnabled: true, quietHideStats: true } }));
    openReply();
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    expect(post.queryByTitle("1 view")).toBeNull();
    expect(post.getByRole("button", { name: "Like post by Sam" })).not.toHaveAttribute("aria-description");
    expect(post.getByRole("link", { name: "Reply in the discussion" })).not.toHaveAttribute("aria-description");
    expect(post.getByRole("button", { name: "Undo repost" })).not.toHaveTextContent("1");
  });
});

describe("post reading layout", () => {
  it("gives two visible copies of the same post distinct, local accessible labels", async () => {
    openReply();
    openReply();
    await waitFor(() => expect(screen.getAllByRole("article", { name: "Sam" })).toHaveLength(2));
    const cards = screen.getAllByRole("article", { name: "Sam" });
    const labelIds = cards.map(card => card.getAttribute("aria-labelledby"));
    expect(new Set(labelIds).size).toBe(2);
    cards.forEach((card, index) => {
      expect(card).toContainElement(document.getElementById(labelIds[index]!));
    });
  });

  it("keeps the author, permalink and moderation menu inside the byline, separate from the body", async () => {
    openReply();
    const card = await screen.findByRole("article", { name: "Alex" });
    const byline = card.querySelector("header")!;
    expect(within(byline).getByRole("link", { name: "Alex" })).toHaveAttribute("href", "/users/Alex");
    expect(within(byline).getByRole("link", { name: "View post by Alex" })).toHaveAttribute("href", "/posts/root");
    expect(within(byline).getByRole("button", { name: "More post actions" })).toBeVisible();
    expect(byline).not.toContainElement(within(card).getByText("Published by Alex"));
  });

  it("keeps a quote a single navigable link without revealing embedded spoilers", async () => {
    openReply(false, undefined, { content: "Commentary", quotedPost: {
      id: "quoted", imageUrl: null, imageAlt: null, createdAt: new Date().toISOString(), content: "Thoughts ||hidden detail|| https://example.test/inside",
      author: { id: "casey", name: "Casey", username: "casey", image: null },
    } });
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    const quote = post.getByRole("link", { name: /Casey.*Thoughts/ });
    expect(quote).toHaveAttribute("href", "/posts/quoted");
    expect(quote.querySelector("a, button, [role=button], [tabindex]")).toBeNull();
    expect(within(quote).getByRole("img", { name: "Spoiler hidden" })).toBeVisible();
    expect(quote).not.toHaveTextContent("hidden detail");
  });

  it("keeps short, multiline articles fully readable and their links keyboard accessible", async () => {
    openReply(false, undefined, { social: { kind: "article", title: "From the workshop" }, content: "A short line.\n".repeat(18) + "https://example.test/notes" });
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    expect(post.getByRole("heading", { name: "From the workshop" })).toBeVisible();
    expect(post.getByRole("link", { name: "https://example.test/notes" })).toHaveAttribute("href", "https://example.test/notes");
    expect(post.queryByRole("button", { name: "Read the whole article" })).toBeNull();
  });

  it("exposes a long article's links only when the reader expands the preview", async () => {
    const { user } = openReply(false, undefined, { social: { kind: "article", title: "Field notes" }, content: "A longer observation. ".repeat(45) + "https://example.test/notes" });
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    const expand = post.getByRole("button", { name: "Read the whole article" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(post.queryByRole("link", { name: "https://example.test/notes" })).toBeNull();
    await user.click(expand);
    expect(post.getByRole("link", { name: "https://example.test/notes" })).toHaveAttribute("href", "https://example.test/notes");
    await user.click(post.getByRole("button", { name: "Show less" }));
    expect(post.queryByRole("link", { name: "https://example.test/notes" })).toBeNull();
  });
});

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
    const { user, intents, views } = openReply();
    const article = await screen.findByRole("article", { name: "Sam" });
    await user.click(within(article).getByRole("button", { name: "Undo repost" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Undo repost" }));
    await waitFor(() => expect(intents).toEqual([{ id: "direct", reposted: false }]));
    const repost = await within(article).findByRole("button", { name: "Repost" });
    await waitFor(() => expect(repost).toBeEnabled());
    expect(repost).toHaveAttribute("aria-pressed", "false");
    expect(views).toEqual(["direct"]);
  });

  it("reacts before the write, protects a pending like, then uses the server count without a second view", async () => {
    const { user, cache, views, like, bookmark, writes } = openReply();
    const card = within(await screen.findByRole("article", { name: "Sam" }));
    const heart = card.getByRole("button", { name: "Like post by Sam" });
    const save = card.getByRole("button", { name: "Bookmark post" });
    await user.click(heart);
    expect(heart).toHaveAttribute("aria-pressed", "true");
    expect(heart).toHaveTextContent("1");
    await user.click(heart);
    await user.click(save);
    expect(save).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(writes).toEqual(["post.toggleLike", "post.toggleBookmark"]));
    bookmark.resolve(true);
    await waitFor(() => expect(save).toBeEnabled());
    // Simulate an independent refresh while the like is still in flight.
    await act(async () => {
      cache.setQueryData(trpc.post.byId.queryKey({ id: "direct" }), old =>
        old && { ...old, post: { ...old.post, bookmarkedByMe: true, likeCount: 4 } });
    });
    expect(heart).toBeDisabled();
    expect(heart).toHaveTextContent("1");
    like.resolve(true);
    await waitFor(() => expect(heart).toBeEnabled());
    expect(heart).toHaveTextContent("7");
    expect(save).toHaveAttribute("aria-pressed", "true");
    expect(views).toEqual(["direct"]);
  });

  it("rolls back both buttons and the count after rejected writes", async () => {
    const { user, views, like, bookmark } = openReply();
    const card = within(await screen.findByRole("article", { name: "Sam" }));
    const heart = card.getByRole("button", { name: "Like post by Sam" });
    const save = card.getByRole("button", { name: "Bookmark post" });
    await user.click(heart);
    await user.click(save);
    expect(heart).toHaveAttribute("aria-pressed", "true");
    expect(save).toHaveAttribute("aria-pressed", "true");
    like.resolve(false);
    bookmark.resolve(false);
    await waitFor(() => expect(heart).toBeEnabled());
    await waitFor(() => expect(save).toBeEnabled());
    expect(heart).toHaveAttribute("aria-pressed", "false");
    expect(heart).toHaveTextContent("0");
    expect(save).toHaveAttribute("aria-pressed", "false");
    expect(views).toEqual(["direct"]);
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


describe("game challenges on post detail", () => {
  const playable = window.location.origin + "/play?game=light-grid";

  it("replaces a bare Play URL and its duplicate link preview, preserving unrelated media", async () => {
    const { router, user, writes } = openReply(false, undefined, {
      content: playable, linkUrl: playable, linkTitle: "Old duplicate link preview",
      imageUrl: "/illustration.png", imageAlt: "Illustration in the post",
    });
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    const launch = post.getByRole("link", { name: "Play: Light Grid" });
    expect(launch).toHaveAttribute("href", "/play?game=light-grid");
    expect(launch).not.toHaveAttribute("target");
    expect(post.queryByText("Old duplicate link preview")).not.toBeInTheDocument();
    expect(post.queryByText(playable)).not.toBeInTheDocument();
    expect(post.getByRole("img", { name: "Illustration in the post" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/posts/direct");
    await user.click(launch);
    expect(await screen.findByRole("heading", { name: "Light Grid", level: 1 })).toBeVisible();
    expect(router.state.location.pathname).toBe("/play");
    expect(router.state.location.search).toEqual({ game: "light-grid" });
    expect(writes).toEqual([]);
  });

  it("does not turn an inline spoiler into a visible challenge", async () => {
    openReply(false, undefined, { content: `||${playable}||` });
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    expect(post.queryByRole("link", { name: "Play: Light Grid" })).not.toBeInTheDocument();
    expect(post.getByRole("button", { name: "Show spoiler" })).toBeVisible();
  });

  it("does not derive a challenge from stale metadata without an authored game link", async () => {
    openReply(false, undefined, { content: "Ordinary edited post", linkUrl: playable });
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    expect(post.queryByRole("link", { name: "Play: Light Grid" })).not.toBeInTheDocument();
    expect(post.getByText("Ordinary edited post")).toBeVisible();
  });

  it("preserves the author's caption and a different ordinary link preview", async () => {
    const ordinary = "https://example.test/ordinary";
    openReply(false, undefined, {
      content: `Try this with me: ${playable}`, linkUrl: ordinary, linkTitle: "Another site",
    });
    const post = within(await screen.findByRole("article", { name: "Sam" }));
    expect(post.getByText("Try this with me:")).toBeVisible();
    expect(post.getByRole("link", { name: /Another site/ })).toHaveAttribute("href", ordinary);
    expect(post.getAllByRole("link", { name: "Play: Light Grid" })).toHaveLength(1);
  });
});
