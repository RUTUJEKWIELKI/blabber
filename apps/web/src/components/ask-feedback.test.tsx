import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
afterEach(() => { vi.unstubAllGlobals(); });

it("fetches recent questions only on demand and separates discovery from resuming your own", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    const input = JSON.parse(searchParams.get("input") ?? "{}");
    const results = pathname.split("/").at(-1)!.split(",").map((method, i) => {
      if (method === "social.askFeedback") {
        const mode = input[i].mode;
        calls.push(mode);
        return { result: { data: { items: [{
          id: mode, authorName: "Alex", createdAt: new Date().toISOString(),
          content: mode === "mine" ? "#Ask My question" : "#Ask Other question",
        }] } } };
      }
      if (method === "extras.discoverPeople") return { result: { data: { people: [] } } };
      return { result: { data: [] } };
    });
    return Response.json(results);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/explore"] }),
    context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  const user = userEvent.setup();
  const respond = await screen.findByRole("tab", { name: "Needs feedback" });
  expect(calls).toEqual([]);
  await user.click(respond);
  expect(await screen.findByRole("link", { name: /Other question/ })).toHaveAttribute("href", "/posts/respond");
  await user.click(screen.getByRole("tab", { name: "My open questions" }));
  expect(await screen.findByRole("link", { name: /My question/ })).toHaveAttribute("href", "/posts/mine");
  expect(screen.queryByText("#Ask Other question")).not.toBeInTheDocument();
  expect(router.state.location.search).toMatchObject({ tab: "mine" });
  expect(calls).toEqual(["respond", "mine"]);
});
