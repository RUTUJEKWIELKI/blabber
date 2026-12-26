import { createMemoryHistory, createRouter } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { routeTree } from "../routeTree.gen";
import { queryClient, trpc } from "@/utils/trpc";
import { leaveViewerSession } from "./auth-client";
import { cachedViewer } from "./viewer-cache";

// Only the auth transport and its broadcast are stubbed. Drive the generated
// routes and actual beforeLoad, session cache and viewer-scoped query client.
const transport = vi.hoisted(() => ({ get: vi.fn(), signal: () => {} }));
vi.mock("better-auth/react", () => ({
  createAuthClient: () => ({
    getSession: transport.get,
    $store: {
      listen: (_name: string, handler: () => void) => { transport.signal = handler; },
      atoms: { session: { subscribe() {} } },
    },
  }),
}));

const session = (id: string) => ({ data: { user: { id } }, error: null });
function makeRouter(path: string) {
  return createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: [path] }),
    defaultPreload: "intent", context: { queryClient, trpc },
  });
}

function expectAuthenticatedPage(router: ReturnType<typeof makeRouter>, pathname: string, owner: string) {
  expect(router.state.location.pathname).toBe(pathname);
  const auth = router.state.matches.find(match => match.routeId === "/_auth");
  expect(auth?.status).toBe("success");
  expect(auth?.context).toMatchObject({ session: { data: { user: { id: owner } } } });
  expect(router.state.matches.every(match => match.status === "success")).toBe(true);
}

afterEach(() => {
  leaveViewerSession();
  transport.get.mockReset();
});

describe("session validation during workspace navigation", () => {
  it("does not fetch per click, preload or history entry, but revalidates after an auth signal", async () => {
    transport.get.mockResolvedValueOnce(session("a")).mockResolvedValueOnce(session("b"));
    const router = makeRouter("/home");
    await router.load();
    expectAuthenticatedPage(router, "/home", "a");
    const privateKey = trpc.post.list.queryKey();
    const previousResult = { items: [], nextCursor: null };
    queryClient.setQueryData(privateKey, previousResult);
    await router.preloadRoute({ to: "/messages/$conversationId", params: { conversationId: "a" } });
    await router.navigate({ to: "/messages" });
    expectAuthenticatedPage(router, "/messages", "a");
    for (const id of ["a", "b"]) {
      await router.navigate({ to: "/messages/$conversationId", params: { conversationId: id } });
      expectAuthenticatedPage(router, `/messages/${id}`, "a");
    }
    router.history.back();
    await router.load();
    expectAuthenticatedPage(router, "/messages/a", "a");
    await router.navigate({ to: "/explore" });
    expectAuthenticatedPage(router, "/explore", "a");
    expect(queryClient.getQueryData(privateKey)).toEqual(previousResult);
    expect(transport.get).toHaveBeenCalledTimes(1);
    transport.signal();
    await router.navigate({ to: "/home" });
    expectAuthenticatedPage(router, "/home", "b");
    expect(cachedViewer(queryClient)).toBe("b");
    expect(queryClient.getQueryData(privateKey)).toBeUndefined();
    expect(transport.get).toHaveBeenCalledTimes(2);
  });

  it("checks again on re-entry from public pages and on a fresh document entry", async () => {
    transport.get.mockResolvedValue(session("a"));
    const router = makeRouter("/home");
    await router.load();
    expectAuthenticatedPage(router, "/home", "a");
    await router.navigate({ to: "/terms" });
    expect(router.state.matches.some(match => match.routeId === "/_auth")).toBe(false);
    expect(transport.get).toHaveBeenCalledTimes(1);
    await router.navigate({ to: "/home" });
    expectAuthenticatedPage(router, "/home", "a");
    expect(transport.get).toHaveBeenCalledTimes(2);
    const freshRouter = makeRouter("/messages");
    await freshRouter.load();
    expectAuthenticatedPage(freshRouter, "/messages", "a");
    expect(transport.get).toHaveBeenCalledTimes(3);
  });
});
