import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { routeTree } from "../../routeTree.gen";
import { trpc } from "@/utils/trpc";
import { agendaMonths } from "./desk";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("@/components/social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));

afterEach(() => vi.unstubAllGlobals());

function page(path: string, values: Record<string, unknown>) {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, window.location.origin);
    const results = url.pathname.split("/").at(-1)!.split(",").map(method => {
      calls.push(method);
      return { result: { data: values[method] ?? [] } };
    });
    return Response.json(url.searchParams.has("batch") ? results : results[0]);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return calls;
}

it("groups actual event rows by local month while keeping the server order without inventing dates", () => {
  const events = ["2027-01-03T12:00", "2027-01-24T12:00", "2027-02-05T12:00", "invalid"].map(startsAt => ({ startsAt }));
  const months = agendaMonths(events, "pl");
  expect(months.map(m => m.label)).toEqual(["styczeń 2027", "luty 2027", ""]);
  expect(months.flatMap(m => m.items)).toEqual(events);
  expect(agendaMonths([], "en")).toEqual([]);
});

it("cancels a shelf deletion without sending a mutation and opens its real collection", async () => {
  const board = { id:"board1", name:"Book covers", description:"Collected editions", kind:"board", itemCount:3 };
  const calls = page("/boards", { "extras.listBoards": {items:[board]}, "extras.getBoard": {board,items:[]} });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", {name:"Delete board: Book covers"}));
  await user.click(screen.getByRole("button", {name:"Cancel"}));
  expect(calls).not.toContain("extras.deleteBoard");
  await user.click(screen.getByRole("button", {name:"Open: Book covers"}));
  expect(await screen.findByRole("heading", {name:"Book covers"})).toBeVisible();
  expect(calls).toContain("extras.getBoard");
});

it("keeps a sealed body hidden and switches mailbox panels from the keyboard", async () => {
  const row = { id:"sealed", title:"For later", isOpen:false, opensAt:"2033-01-05", isAuthor:false,
    seen:false, author:null, recipients:[], body:"Do not show this", mediaUrls:[], audioUrl:null };
  page("/time-capsule", { "unique.myCapsules":{received:[row],sent:[{...row,id:"sent", title:"For spring"}]},
    "unique.notifications":{items:[],unreadCount:0} });
  const incoming = await screen.findByRole("tab", {name:"For you",selected:true});
  expect(within(screen.getByRole("tabpanel")).getByRole("heading",{name:"For later"})).toBeVisible();
  expect(screen.queryByText(row.body)).toBeNull();
  incoming.focus();
  await userEvent.setup().keyboard("{End}");
  expect(screen.getByRole("tab",{name:"Sent by you",selected:true})).toHaveFocus();
  expect(within(screen.getByRole("tabpanel")).getByRole("heading",{name:"For spring"})).toBeVisible();
  expect(screen.queryByRole("heading",{name:"For later"})).toBeNull();
});
