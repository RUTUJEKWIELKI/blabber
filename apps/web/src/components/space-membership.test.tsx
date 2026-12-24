import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";
import { DeleteSpaceControl } from "./spaces/delete-space-control";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));

afterEach(() => { vi.unstubAllGlobals(); });

it("shows channel membership without treating an entire space as joined and checks again on reopen", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const space = { id: "makers", name: "Makers", owner: { name: "Lee" }, rules: "Be helpful.", channelCount: 2, mine: false };
  let joined = true;
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    return Response.json(pathname.split("/").at(-1)!.split(",").map(method => {
      if (method === "extras.listSpaces") return { result: { data: { items: [space] } } };
      if (method === "extras.getSpace") return { result: { data: { space, channels: [
        { id: "open", name: "News", type: "channel", joined: false, isPublic: true, memberCount: 4 },
        ...(joined ? [{ id: "club", name: "Club", type: "group", joined: true, pinned: true, canPin: false, isPublic: false, memberCount: 3 }] : []),
      ] } } };
      return { result: { data: [] } };
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/spaces"] }), context: { queryClient, trpc },
  });
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  await user.click(await screen.findByRole("link", { name: "Open Makers" }));
  expect(await screen.findByRole("link", { name: /Club.*Joined/ })).toHaveAttribute("href", "/messages/club");
  expect(screen.getByRole("link", { name: /News.*Public preview/ })).toHaveAttribute("href", "/messages/open");
  expect(screen.getAllByRole("link")[0]).toHaveTextContent("Pinned discussion");
  expect(screen.getByText("Be helpful.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Edit rules" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete Space" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Unpin/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to spaces" }));
  joined = false;
  await user.click(await screen.findByRole("link", { name: "Open Makers" }));
  expect(await screen.findByRole("link", { name: /News.*Public preview/ })).toBeVisible();
  expect(screen.queryByText("Club")).toBeNull();
  expect(screen.queryByText("Pinned discussion")).toBeNull();
});

it("lets the owner edit plain text rules and pin only discussions they administer", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const space = { id: "makers", name: "Makers", owner: { name: "Lee" }, channelCount: 2, mine: true };
  const writes: unknown[] = [];
  let rules = "";
  let pin: string | null = null;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    return Response.json(pathname.split("/").at(-1)!.split(",").map((method, index) => {
      if (method === "extras.listSpaces") return { result: { data: { items: [space] } } };
      if (method === "extras.getSpace") return { result: { data: { space: { ...space, rules }, channels: [
        { id: "news", name: "News", type: "channel", joined: true, isPublic: true, memberCount: 4, pinned: false, canPin: false },
        { id: "club", name: "Club", type: "group", joined: true, isPublic: false, memberCount: 3, pinned: pin === "club", canPin: true },
      ] } } };
      if (method === "chat.listConversations") return { result: { data: { items: [
        { id: "ok", name: "Free group", type: "group", myRole: "admin", myStatus: "active", spaceId: null },
        { id: "taken", name: "Other space", type: "group", myRole: "owner", myStatus: "active", spaceId: "away" },
        { id: "not-mine", name: "Not managed", type: "group", myRole: "member", myStatus: "active", spaceId: null },
      ] } } };
      if (method === "extras.updateSpaceGuide") {
        const input = JSON.parse(String(init?.body))[index];
        writes.push(input);
        if (input.action === "rules") rules = input.rules;
        if (input.action === "pin") pin = input.conversationId;
        return { result: { data: { spaceId: "makers" } } };
      }
      return { result: { data: [] } };
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/spaces"] }), context: { queryClient, trpc },
  });
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  await user.click(await screen.findByRole("link", { name: "Open Makers" }));
  expect(screen.queryByText("Free group")).toBeNull();
  await user.click(await screen.findByRole("button", { name: "Manage" }));
  expect(await screen.findByText("Free group")).toBeVisible();
  expect(screen.queryByText("Other space")).toBeNull();
  expect(screen.queryByText("Not managed")).toBeNull();
  expect(screen.queryByRole("button", { name: "Pin discussion: News" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Edit rules" }));
  const editor = screen.getByRole("textbox", { name: "Space rules" });
  expect(editor).toHaveAttribute("maxlength", "2000");
  await user.type(editor, "  <strong>Be kind</strong>  ");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("<strong>Be kind</strong>")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Pin discussion: Club" }));
  await user.click(await screen.findByRole("button", { name: "Unpin discussion: Club" }));
  expect(await screen.findByRole("button", { name: "Pin discussion: Club" })).toBeVisible();
  expect(writes).toEqual([
    { action: "rules", spaceId: "makers", rules: "<strong>Be kind</strong>" },
    { action: "pin", spaceId: "makers", conversationId: "club" },
    { action: "pin", spaceId: "makers", conversationId: null },
  ]);
});

it("lets the owner cancel safely, then delete only after exact confirmation, and retry a failed request", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const space = { id: "makers", name: "Makers", owner: { name: "Lee" }, channelCount: 0, mine: true };
  const writes: unknown[] = [];
  let deleted = false;
  let finish!: () => void;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    return Response.json(await Promise.all(pathname.split("/").at(-1)!.split(",").map(async (method, index) => {
      if (method === "extras.listSpaces") return { result: { data: { items: deleted ? [] : [space] } } };
      if (method === "extras.getSpace") return { result: { data: { space, channels: [] } } };
      if (method === "chat.listConversations") return { result: { data: { items: [] } } };
      if (method === "extras.deleteSpace") {
        writes.push(JSON.parse(String(init?.body))[index]);
        if (writes.length === 1) return { error: { message: "Unavailable", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } } };
        await new Promise<void>((resolve) => { finish = resolve; });
        deleted = true;
        return { result: { data: { ok: true } } };
      }
      return { result: { data: [] } };
    })));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/spaces"] }), context: { queryClient, trpc },
  });
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  await user.click(await screen.findByRole("link", { name: "Open Makers" }));
  await user.click(await screen.findByRole("button", { name: "Manage" }));
  const trigger = await screen.findByRole("button", { name: "Delete Space" });
  await user.click(trigger);
  const initial = screen.getByRole("dialog", { name: "Delete Space" });
  expect(within(initial).getByRole("textbox")).toHaveFocus();
  expect(within(initial).getByText(/including its description, rules, and pinned discussion/)).toBeVisible();
  expect(within(initial).getByText(/Linked groups, channels, and messages stay intact/)).toBeVisible();
  expect(within(initial).getByRole("button", { name: "Delete Space" })).toBeDisabled();
  await user.type(within(initial).getByRole("textbox"), "makers{Enter}");
  expect(writes).toEqual([]);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  const dialog = within(screen.getByRole("dialog"));
  const field = dialog.getByRole("textbox", { name: /Type the Space name to confirm.*Makers/ });
  expect(field).toHaveValue("");
  await user.type(field, "Makers ");
  expect(dialog.getByRole("button", { name: "Delete Space" })).toBeDisabled();
  await user.keyboard("{Backspace}");
  await user.click(dialog.getByRole("button", { name: "Delete Space" }));
  expect(await dialog.findByRole("alert")).toBeVisible();
  expect(field).toHaveValue("Makers");
  await user.click(dialog.getByRole("button", { name: "Delete Space" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  expect(field).toHaveFocus();
  await user.keyboard("{Escape}{Enter}");
  expect(screen.getByRole("dialog")).toBeVisible();
  finish();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(writes).toEqual(Array(2).fill({ spaceId: "makers", confirmation: "Makers" }));
  expect(screen.queryByRole("link", { name: "Open Makers" })).toBeNull();
  expect(screen.getByRole("region", { name: "Spaces" })).toHaveFocus();
});

it("accepts the Space name typed in a different Unicode normalization", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const writes: unknown[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    return Response.json(pathname.split("/").at(-1)!.split(",").map((method, index) => {
      if (method === "extras.deleteSpace") writes.push(JSON.parse(String(init?.body))[index]);
      return { result: { data: method === "extras.listSpaces" ? { items: [] } : { ok: true } } };
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  // Stored decomposed (NFD), as another device might have saved it.
  render(<QueryClientProvider client={queryClient}><I18nProvider>
    <DeleteSpaceControl spaceId="cafe" name={"Cafe\u0301"} onExit={() => {}} />
  </I18nProvider></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Delete Space" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.type(dialog.getByRole("textbox"), "Caf\u00e9"); // typed composed (NFC)
  const confirm = dialog.getByRole("button", { name: "Delete Space" });
  expect(confirm).toBeEnabled();
  await user.click(confirm);
  await waitFor(() => expect(writes).toEqual([{ spaceId: "cafe", confirmation: "Caf\u00e9" }]));
});

it("filters the loaded directory, opens a deep link and preserves filters when returning", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const items = [
    { id: "atelier", name: "Atelier", owner: { name: "Zoé", username: "photo" }, description: "Weekend walks", mine: true, channelCount: 0 },
    { id: "studio", name: "Studio", owner: { name: "Kim", username: "km" }, description: "Print and photo", mine: false, channelCount: 2 },
  ];
  let managementFetches = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    return Response.json(pathname.split("/").at(-1)!.split(",").map(method => {
      if (method === "extras.listSpaces") return { result: { data: { items } } };
      if (method === "extras.getSpace") return { result: { data: { space: items[0], channels: [] } } };
      if (method === "chat.listConversations") {
        managementFetches++;
        return { result: { data: { items: [] } } };
      }
      return { result: { data: [] } };
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/spaces"] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  const user = userEvent.setup();
  await screen.findByRole("link", { name: "Open Studio" });
  const search = screen.getByRole("searchbox", { name: "Search spaces" });
  await user.type(search, "zoe weekend");
  const card = screen.getByRole("link", { name: "Open Atelier" });
  expect(card).toHaveAttribute("href", "/spaces?space=atelier");
  expect(screen.queryByRole("link", { name: "Open Studio" })).toBeNull();
  await user.click(card);
  expect(await screen.findByRole("heading", { name: "Atelier", level: 1 })).toHaveFocus();
  expect(router.state.location.search).toMatchObject({ space: "atelier" });
  expect(managementFetches).toBe(0);
  await user.click(screen.getByRole("button", { name: "Back to spaces" }));
  expect(await screen.findByRole("searchbox")).toHaveValue("zoe weekend");
  await waitFor(() => expect(screen.getByRole("link", { name: "Open Atelier" })).toHaveFocus());
  await user.click(screen.getByRole("button", { name: "Clear search" }));
  await user.click(screen.getByRole("button", { name: "Your spaces" }));
  expect(screen.queryByRole("link", { name: "Open Studio" })).toBeNull();
  await user.type(screen.getByRole("searchbox"), "unknown");
  const empty = screen.getByRole("button", { name: "Clear filters" });
  await user.click(empty);
  expect(screen.getByRole("link", { name: "Open Studio" })).toBeVisible();
  expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("searchbox")).toHaveFocus();
});

it.each([false, true])("restores a Space after the debounced directory loads unless the user moves focus: %s", async (moveFocus) => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const space = { id: "makers", name: "Makers", owner: { name: "Lee" }, mine: true, channelCount: 0 };
  let release!: () => void;
  const delayedList = new Promise<void>(resolve => { release = resolve; });
  let blocked = false;
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    return Response.json(await Promise.all(pathname.split("/").at(-1)!.split(",").map(async method => {
      if (method === "extras.listSpaces") {
        if (blocked) await delayedList;
        return { result: { data: { items: [space] } } };
      }
      if (method === "extras.getSpace") return { result: { data: { space, channels: [] } } };
      return { result: { data: [] } };
    })));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/spaces"] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  const user = userEvent.setup();
  await screen.findByRole("link", { name: "Open Makers" });
  const search = screen.getByRole("searchbox", { name: "Search spaces" });
  blocked = true;
  // Simulate pointer activation in browsers that do not move focus to links.
  fireEvent.change(search, { target: { value: "Makers" } });
  fireEvent.click(screen.getByRole("link", { name: "Open Makers" }));
  expect(await screen.findByRole("heading", { name: "Makers", level: 1 })).toHaveFocus();
  // Wait for the debounced query to exist in the cache while the detail is open.
  const key = trpc.extras.listSpaces.queryOptions({ query: "Makers", yours: undefined, cursor: undefined }).queryKey;
  await waitFor(() => expect(queryClient.getQueryState(key)?.status).toBe("pending"));
  router.history.back();
  const resumedSearch = await screen.findByRole("searchbox", { name: "Search spaces" });
  expect(resumedSearch).toHaveValue("Makers");
  expect(screen.queryByRole("link", { name: "Open Makers" })).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Spaces" })).toHaveFocus();
  if (moveFocus) await user.click(resumedSearch);
  release();
  const returnedCard = await screen.findByRole("link", { name: "Open Makers" });
  await waitFor(() => expect(moveFocus ? resumedSearch : returnedCard).toHaveFocus());
});
