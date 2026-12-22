import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { routeTree } from "../routeTree.gen";
import { trpc } from "@/utils/trpc";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));

afterEach(() => { vi.unstubAllGlobals(); });

it("opens a linked Common tab and keeps keyboard selection, panel and URL in sync", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, window.location.origin);
    const results = url.pathname.split("/").at(-1)!.split(",").map(() => ({ result: { data: [] } }));
    return Response.json(url.searchParams.has("batch") ? results : results[0]);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/common?tab=polls"] }), context: { queryClient, trpc },
  });
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  const polls = await screen.findByRole("tab", { name: "Polls", selected: true });
  const goals = screen.getByRole("tab", { name: "Goals" });
  expect(polls).toHaveAttribute("tabindex", "0");
  expect(goals).toHaveAttribute("tabindex", "-1");
  polls.focus();
  await user.keyboard("{Home}");
  await waitFor(() => expect(router.state.location.search).toMatchObject({ tab: "goals" }));
  expect(goals).toHaveFocus();
  expect(screen.getByRole("tabpanel", { name: "Goals" }).id).toBe(goals.getAttribute("aria-controls"));
  await user.keyboard("{ArrowRight}");
  expect(await screen.findByRole("tabpanel", { name: "Polls" })).toBeVisible();
  expect(polls).toHaveFocus();
});

it.each([true, false])("shows the Common Ground editor by default only when setup is needed (%s)", async (needsInterests) => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, window.location.origin);
    const results = url.pathname.split("/").at(-1)!.split(",").map((method) => {
      const fixture: Record<string, unknown> = {
        "extras.commonGround": { people: [], groups: [], events: [], discussions: [], needsInterests },
        "extras.discoverPeople": { people: [] },
        "unique.commonGround2": { people: [] },
        "unique.interestCatalog2": { all: ["music"], max: 16 },
        "unique.myInterests2": { slugs: needsInterests ? [] : ["music"], custom: [] },
        "unique.listGoals": [],
      };
      return { result: { data: fixture[method] ?? [] } };
    });
    return Response.json(url.searchParams.has("batch") ? results : results[0]);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/common-ground"] }), context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  const toggle = await screen.findByRole("button", { name: "Your interests", expanded: needsInterests });
  const editor = document.getElementById(toggle.getAttribute("aria-controls")!)!;
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(toggle).toHaveAttribute("aria-expanded", String(needsInterests));
  if (needsInterests) expect(editor).toBeVisible();
  else expect(editor).not.toBeVisible();
  await userEvent.setup().click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", String(!needsInterests));
});
