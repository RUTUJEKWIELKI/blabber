import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";

import { chatDraftKey } from "./chat-ui";
import { draftStorageKey, listLocalDrafts } from "./drafts";
import { routeTree } from "../routeTree.gen";

// Regression (A02): the conversation list page used to be
// routes/_auth/messages.tsx, which made it the *parent layout* of
// messages.$conversationId. Without an <Outlet /> the thread route
// matched (URL changed to /messages/<id>) but never rendered, so the
// panel kept showing "Select a conversation from the list" and the
// mini-chat "Open full conversation" link only closed the mini window.
// The list is now messages.index.tsx, a sibling of the thread route.
// These tests drive the real generated route tree headlessly.

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    getSession: async () => ({ data: { user: { id: "me" } }, error: null }),
  },
}));

function makeRouter(initialEntry: string) {
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const router = createRouter({
    routeTree,
    history,
    // Route context is only read by components, which never render here.
    context: { trpc: undefined, queryClient: undefined } as never,
  });
  return { router, history };
}

function matchIds(router: ReturnType<typeof makeRouter>["router"]) {
  return router.state.matches.map((match) => match.routeId);
}

function conversationParam(router: ReturnType<typeof makeRouter>["router"]) {
  const match = router.state.matches.find(
    (m) => m.routeId === "/_auth/messages/$conversationId",
  );
  return (match?.params as { conversationId?: string } | undefined)?.conversationId;
}

describe("messages routing", () => {
  it("deep-link /messages/<id> matches the thread, not the list page", async () => {
    const { router } = makeRouter("/messages/conv-a");
    await router.load();
    // Exact chain: no list-page layout may sit between _auth and the
    // thread (that extra parent without <Outlet /> was the bug).
    expect(matchIds(router)).toEqual([
      "__root__",
      "/_auth",
      "/_auth/messages/$conversationId",
    ]);
    expect(conversationParam(router)).toBe("conv-a");
    expect(router.state.location.pathname).toBe("/messages/conv-a");
  });

  it("/messages matches only the list (index) route", async () => {
    const { router } = makeRouter("/messages");
    await router.load();
    expect(matchIds(router)).toEqual(["__root__", "/_auth", "/_auth/messages/"]);
  });

  it("clicking a conversation, switching, back and forward keep URL and match in sync", async () => {
    const { router, history } = makeRouter("/messages");
    await router.load();
    expect(matchIds(router)).toContain("/_auth/messages/");

    // Conversation click / mini-chat "Open full conversation".
    await router.navigate({
      to: "/messages/$conversationId",
      params: { conversationId: "conv-a" },
    } as never);
    expect(conversationParam(router)).toBe("conv-a");
    expect(matchIds(router)).not.toContain("/_auth/messages/");

    // Switching straight to another conversation (group/channel/dm alike).
    await router.navigate({
      to: "/messages/$conversationId",
      params: { conversationId: "conv-b" },
    } as never);
    expect(conversationParam(router)).toBe("conv-b");

    history.back();
    await router.load();
    expect(conversationParam(router)).toBe("conv-a");

    history.back();
    await router.load();
    expect(matchIds(router)).toContain("/_auth/messages/");
    expect(matchIds(router)).not.toContain("/_auth/messages/$conversationId");

    history.forward();
    await router.load();
    expect(conversationParam(router)).toBe("conv-a");
  });
});

describe("chat drafts", () => {
  it("isolates accounts and threads even when IDs contain delimiters", () => {
    expect(chatDraftKey("a", "group")).not.toBe(chatDraftKey("b", "group"));
    expect(chatDraftKey("a", "group")).not.toBe(chatDraftKey("a", "other"));
    expect(chatDraftKey("a:b", "c")).not.toBe(chatDraftKey("a", "b:c"));
  });

  it("never lists private chat text as a post draft, including legacy ownerless chat keys", () => {
    localStorage.setItem("incommon:draft:chat:thread", "legacy DM");
    localStorage.setItem(chatDraftKey("me", "thread"), "new DM");
    localStorage.setItem(draftStorageKey("me"), "post");
    localStorage.setItem(draftStorageKey("me", "p1"), "reply");
    try {
      expect(listLocalDrafts(localStorage, "me").map((row) => row.content).sort()).toEqual(["post", "reply"]);
      expect(localStorage.getItem("incommon:draft:chat:thread")).toBe("legacy DM");
    } finally {
      localStorage.clear();
    }
  });
});
