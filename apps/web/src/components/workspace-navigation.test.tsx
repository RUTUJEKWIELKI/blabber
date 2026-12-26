import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { routeTree } from "../routeTree.gen";
import { MINI_CHAT_EVENT } from "@/components/chat/chat-api";
import { setCachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";

const auth = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null, isPending: false }), getSession: auth.get },
  getSessionCached: (...args: unknown[]) => auth.get(...args),
}));

const requested: string[] = [];

function session(id = "alex") {
  return { data: { user: { id, username: id, name: id, email: id + "@example.test" }, session: { userId: id } } };
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/home"] }), context: { queryClient: client, trpc } });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, client };
}
const shell = () => document.querySelector<HTMLElement>("[data-workspace-shell]");
const nav = () => document.querySelector<HTMLElement>("[data-workspace-navigation]");
const rail = () => document.querySelector<HTMLElement>("[data-workspace-rail]");
const mini = () => document.querySelector<HTMLElement>("[data-mini-chat]");

async function openDraft() {
  await screen.findByRole("heading", { name: "The Common Room" });
  act(() => { window.dispatchEvent(new CustomEvent(MINI_CHAT_EVENT, { detail: { conversationId: "a-dm", ownerId: "alex" } })); });
  const editor = await within(mini()!).findByRole("textbox", { name: /write a message/i });
  fireEvent.change(editor, { target: { value: "Only in this draft" } });
  expect(editor).toHaveValue("Only in this draft");
  return editor;
}

beforeEach(() => {
  requested.length = 0;
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  auth.get.mockReset().mockResolvedValue(session());
  const original = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation(query => {
    const result = original.call(window, query);
    if (query === "(width >= 80rem)") Object.defineProperty(result, "matches", { value: true });
    return result;
  });
  // Real generated router, app providers, shell, thread, composer and i18n;
  // only network I/O is synthetic. Refetches receive the same real contract.
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost");
    if (!url.pathname.includes("/trpc/")) return new Response(null, { status: 404 });
    const data: Record<string, unknown> = {
      "chat.getConversation": { id: "a-dm", type: "dm", myRole: "member", myStatus: "active", name: "Test conversation", participants: [
        { id: "alex", name: "Alex", username: "alex", image: null }, { id: "peer", name: "Peer", username: "peer", image: null },
      ] },
      "chat.messages": { items: [], nextCursor: null }, "chat.typing": { ok: true },
      "etap1.syncState": { items: [] }, "chat.unreadCount": { count: 0 },
      "admin.me": { isStaff: false }, "unique.myInterests2": { slugs: ["tech"] },
      "user.suggestions": [{ id: "peer", username: "peer", name: "Test peer", image: null, isFollowing: false }],
      "post.trendingHashtags": [], "post.autocomplete": { users: [], hashtags: [] },
    };
    const keys = decodeURIComponent(url.pathname.split("/trpc/")[1]!).split(",");
    requested.push(...keys);
    const responses = keys.map(key =>
      Object.hasOwn(data, key) ? { result: { data: data[key] } }
        : { error: { message: "Unavailable in this fixture", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } } });
    return Response.json(url.searchParams.has("batch") ? responses : responses[0]);
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("authenticated workspace continuity", () => {
  it("keeps the actual draft, both rail elements and drawer state across routes and slow center-only transitions", async () => {
    const { router } = mount();
    const editor = await openDraft();
    const original = { shell: shell(), nav: nav(), rail: rail(), mini: mini() };
    const search = within(original.rail!).getByRole("combobox");
    fireEvent.change(search, { target: { value: "saved rail query" } });
    const details = original.rail!.querySelectorAll("details")[1]!;
    fireEvent.click(details.querySelector("summary")!);
    expect(details.open).toBe(true);
    function expectContinuity() {
      expect(shell()).toBe(original.shell);
      expect(nav()).toBe(original.nav);
      expect(rail()).toBe(original.rail);
      expect(mini()).toBe(original.mini);
      expect(document.querySelectorAll("[data-mini-chat]")).toHaveLength(1);
      expect(editor).toBeInTheDocument();
      expect(editor).toHaveValue("Only in this draft");
    }
    let release!: () => void;
    auth.get.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(session()); }));
    let pending!: Promise<void>;
    act(() => { pending = router.navigate({ to: "/messages" }); });
    await waitFor(() => expect(shell()!.querySelector("#main-content .room-loader")).toBeInTheDocument());
    expectContinuity();
    expect(rail()).not.toBeVisible();
    await act(async () => { release(); await pending; });
    await screen.findByRole("heading", { name: "Messages" });
    expectContinuity();
    expect(within(nav()!).getByRole("link", { name: /^Messages$/i })).toHaveAttribute("aria-current", "page");
    await act(async () => { await router.navigate({ to: "/explore" }); });
    await screen.findByRole("heading", { name: "Explore" });
    expectContinuity();
    expect(rail()).toBeVisible();
    expect(details.open).toBe(true);
    expect(search).toHaveValue("saved rail query");
    await act(async () => { router.history.back(); await router.load(); });
    await screen.findByRole("heading", { name: "Messages" });
    expectContinuity();
  });

  it("does not fetch hidden shelf data or keep a hover preview above the inbox", async () => {
    const { client, router } = mount();
    await screen.findByRole("heading", { name: "The Common Room" });
    const pane = rail()!;
    const people = pane.querySelector("details")!;
    fireEvent.click(people.querySelector("summary")!);
    const person = await within(pane).findByRole("link", { name: /Test peer/ });
    fireEvent.pointerEnter(person.parentElement!, { pointerType: "mouse" });
    await waitFor(() => expect(requested).toContain("user.profile"));
    expect(document.querySelector('[role="group"][aria-label*="Test peer"]')).not.toBeNull();
    await act(async () => { await router.navigate({ to: "/messages" }); });
    await screen.findByRole("heading", { name: "Messages" });
    expect(document.querySelector('[role="group"][aria-label*="Test peer"]')).toBeNull();
    const calls = requested.filter(key => key === "user.suggestions").length;
    await act(async () => { await client.invalidateQueries(trpc.user.suggestions.queryFilter({ limit: 5 })); });
    expect(requested.filter(key => key === "user.suggestions")).toHaveLength(calls);
    expect(people.open).toBe(true);
    await act(async () => { await router.navigate({ to: "/explore" }); });
    await waitFor(() => expect(requested.filter(key => key === "user.suggestions").length).toBeGreaterThan(calls));
  });

  // Cross-document E2EE navigation is covered in workspace-continuity.spec.ts;
  // jsdom deliberately cannot follow a real document reload.
  it.each(["/onboarding", "/terms"] as const)("never retains the legacy conversation on %s or after returning from it", async to => {
    const { router } = mount();
    const editor = await openDraft();
    const original = mini();
    await act(async () => { await router.navigate({ to: "/admin" }); });
    expect(mini()).toBe(original);
    expect(editor).toHaveValue("Only in this draft");
    expect(shell()).toBeNull();
    await act(async () => { await router.navigate({ to }); });
    expect(mini()).toBeNull();
    expect(editor).not.toBeInTheDocument();
    await act(async () => { await router.navigate({ to: "/home" }); });
    expect(mini()).toBeNull();
  });

  it("drops previous-owner drafts and ignores late or unscoped open events", async () => {
    const { client } = mount();
    const editor = await openDraft();
    const previousShell = shell();
    auth.get.mockResolvedValue(session("bob"));
    act(() => { setCachedViewer(client, "bob"); });
    await waitFor(() => { expect(shell()).not.toBeNull(); expect(shell()).not.toBe(previousShell); });
    expect(editor).not.toBeInTheDocument();
    for (const ownerId of [undefined, "alex"]) {
      act(() => { window.dispatchEvent(new CustomEvent(MINI_CHAT_EVENT, { detail: { conversationId: "a-dm", ownerId } })); });
      expect(mini()).toBeNull();
    }
  });
});
