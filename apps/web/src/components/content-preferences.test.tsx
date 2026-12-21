import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contentPreferencesKey } from "@/lib/content-preferences";
import { PostCard, type FeedPost } from "./post-card";
import { ContentPreferenceSettings } from "./content-preference-settings";

const secret = "https://example.test/covered-photo.jpg";
const post: FeedPost = {
  id: "sample", parentId: null, createdAt: "2026-01-01T10:00:00Z", content: "An account of a storm.",
  author: { id: "owner", name: "Alex", username: "alex", image: null, isPrivate: false },
  likeCount: 0, likedByMe: false, replyCount: 0, imageUrl: secret, imageAlt: "A fallen tree",
  social: { postId: "sample", authorId: "owner", visibility: "public", friendsListId: null, kind: "post", threadId: null,
    threadPosition: null, threadTotal: null, title: null, gallery: null, spoiler: false, contentWarning: "Storm damage",
    replyPolicy: "everyone", quotePolicy: "everyone", discussionClosed: false, bestReplyId: null },
};
const covered = { display: "blur", recommendations: "less", canAutoShow: false } as const;

function mount(initial: FeedPost = post, preference: unknown = covered, settings = false) {
  localStorage.setItem("incommon:language", "en");
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  cache.setQueryData(contentPreferencesKey("reader"), preference);
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    const request = new URL(url, window.location.origin);
    const inputs = JSON.parse(String(opts.body || request.searchParams.get("input") || "{}"));
    const result = request.pathname.split("/").at(-1)!.split(",").map((method, i) => {
      if (method === "account.setContentPreferences") { writes.push(inputs[i]); return { result: { data: { ...inputs[i], canAutoShow: false } } }; }
      if (method === "account.contentPreferences") return { result: { data: { ...covered, display: "hide" } } };
      return { result: { data: method === "social.translationStatus" ? { configured: true } : [] } };
    });
    return Response.json(result);
  });
  function Fixture() {
    const [viewer, setViewer] = useState("reader");
    return <><button onClick={() => setViewer("other")}>Switch viewer</button>
      {settings && <ContentPreferenceSettings viewerId={viewer} />}
      <PostCard currentUserId={viewer} post={initial} /></>;
  }
  const router = createRouter({ routeTree: createRootRoute({ component: Fixture }), history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(<QueryClientProvider client={cache}><RouterProvider router={router} /></QueryClientProvider>);
  return { cache, writes, user: userEvent.setup() };
}
afterEach(() => vi.unstubAllGlobals());

describe("warning covers", () => {
  it("keeps body, URL and alternative previews out of the DOM until opened", async () => {
    const { user } = mount();
    const open = await screen.findByRole("button", { name: "Show content" });
    expect(document.body.innerHTML).not.toContain(secret);
    expect(screen.queryByText(post.content)).toBeNull();
    await user.click(screen.getByRole("button", { name: "More post actions" }));
    expect(await screen.findByRole("menu")).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Download post card as SVG" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Translate" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Repost" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "Repost" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Quote" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(open);
    expect(screen.getByAltText("A fallen tree")).toHaveAttribute("src", secret);
    expect(screen.getByText(post.content)).toBeVisible();
    const close = screen.getByRole("button", { name: "Close" });
    expect(close).toHaveAttribute("aria-expanded", "true");
    await user.click(close);
    expect(document.body.innerHTML).not.toContain(secret);
    await user.click(screen.getByRole("button", { name: "Show content" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch viewer" }));
    expect(document.body.innerHTML).not.toContain(secret);
    expect(screen.queryByRole("button", { name: "Show content" })).toBeNull();
  });
  it("closes a previous reveal on Hide and does not restore it after switching back", async () => {
    const { cache, user } = mount();
    await user.click(await screen.findByRole("button", { name: "Show content" }));
    await act(async () => { cache.setQueryData(contentPreferencesKey("reader"), { ...covered, display: "hide" }); });
    await screen.findByText("Content hidden");
    expect(document.body.innerHTML).not.toContain(secret);
    expect(screen.queryByRole("button", { name: "Show content" })).toBeNull();
    await act(async () => { cache.setQueryData(contentPreferencesKey("reader"), covered); });
    await screen.findByRole("button", { name: "Show content" });
    expect(document.body.innerHTML).not.toContain(secret);
  });
  it("does not offer an age override for an explicitly restricted marker or malformed preference", async () => {
    mount({ ...post, content: "[NSFW] restricted" }, { display: "show", canAutoShow: true });
    await screen.findByRole("button", { name: "Switch viewer" });
    expect(screen.queryByRole("article")).toBeNull();
    expect(document.body.innerHTML).not.toContain(secret);
  });
  it("fails closed for an unrecognized ordinary-warning policy", async () => {
    mount(post, { display: "blur", canAutoShow: true });
    await screen.findByText("Content hidden");
    expect(screen.queryByRole("button", { name: "Show content" })).toBeNull();
    expect(document.body.innerHTML).not.toContain(secret);
  });
  it("keeps non-adult spoilers independent of the warning setting", async () => {
    const { user } = mount({ ...post, social: { ...post.social!, spoiler: true, contentWarning: null } }, { ...covered, display: "hide" });
    await user.click(await screen.findByRole("button", { name: "Show content" }));
    expect(screen.getByAltText("A fallen tree")).toBeVisible();
  });
  it("persists only allowed settings and updates an already-open card", async () => {
    const { writes, user } = mount(post, covered, true);
    await user.click(await screen.findByRole("button", { name: "Always hide" }));
    await screen.findByText("Content hidden");
    await user.click(screen.getByRole("button", { name: "Standard mix" }));
    await waitFor(() => expect(writes).toEqual([{ display: "hide", recommendations: "less" }, { display: "hide", recommendations: "standard" }]));
    expect(screen.queryByRole("button", { name: "Show content" })).toBeNull();
  });
});
