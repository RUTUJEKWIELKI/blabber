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
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));

afterEach(() => { vi.unstubAllGlobals(); });

it("shows channel membership without treating an entire space as joined and checks again on reopen", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const space = { id: "makers", name: "Makers", owner: { name: "Lee" }, channelCount: 2, mine: false };
  let joined = true;
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    return Response.json(pathname.split("/").at(-1)!.split(",").map(method => {
      if (method === "extras.listSpaces") return { result: { data: { items: [space] } } };
      if (method === "extras.getSpace") return { result: { data: { space, channels: [
        { id: "open", name: "News", type: "channel", joined: false, isPublic: true, memberCount: 4 },
        ...(joined ? [{ id: "club", name: "Club", type: "group", joined: true, isPublic: false, memberCount: 3 }] : []),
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
  await user.click(await screen.findByRole("button", { name: "Open" }));
  expect(await screen.findByRole("link", { name: /Club.*Joined/ })).toHaveAttribute("href", "/messages/club");
  expect(screen.getByRole("link", { name: /News.*Public preview/ })).toHaveAttribute("href", "/messages/open");
  await user.click(screen.getByRole("button", { name: "Back to spaces" }));
  joined = false;
  await user.click(await screen.findByRole("button", { name: "Open" }));
  expect(await screen.findByRole("link", { name: /News.*Public preview/ })).toBeVisible();
  expect(screen.queryByText("Club")).toBeNull();
});
