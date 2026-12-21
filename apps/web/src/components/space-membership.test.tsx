import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { trpc } from "@/utils/trpc";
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
  await user.click(await screen.findByRole("button", { name: "Open Makers" }));
  expect(await screen.findByRole("link", { name: /Club.*Joined/ })).toHaveAttribute("href", "/messages/club");
  expect(screen.getByRole("link", { name: /News.*Public preview/ })).toHaveAttribute("href", "/messages/open");
  expect(screen.getAllByRole("link")[0]).toHaveTextContent("Pinned discussion");
  expect(screen.getByText("Be helpful.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Edit rules" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Unpin/ })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Back to spaces" }));
  joined = false;
  await user.click(await screen.findByRole("button", { name: "Open Makers" }));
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
  await user.click(await screen.findByRole("button", { name: "Open Makers" }));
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
