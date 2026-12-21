import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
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
vi.mock("./post-feed", () => ({ PostFeed: () => null }));

afterEach(() => vi.unstubAllGlobals());

it("scopes collection actions and supports cancelling deletion with keyboard or pointer", async () => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    const results = pathname.split("/").at(-1)!.split(",").map(method => {
      calls.push(method);
      return { result: { data: method === "safety.collections" ? [{ id: "notes", name: "Reading notes", count: 8 }] : [] } };
    });
    return Response.json(searchParams.has("batch") ? results : results[0]);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/bookmarks"] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  const user = userEvent.setup();
  const group = within(await screen.findByRole("group", { name: "Reading notes" }));
  expect(group.getByRole("button", { name: /share collection.*reading notes/i })).toBeVisible();
  const trigger = group.getByRole("button", { name: "Delete collection Reading notes" });
  await user.click(trigger);
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  await user.tab();
  expect(group.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  await user.click(trigger);
  await user.click(group.getByRole("button", { name: "Cancel" }));
  expect(trigger).toHaveFocus();
  expect(group.queryByRole("button", { name: "Confirm?" })).toBeNull();
  expect(calls).not.toContain("safety.deleteCollection");
});
