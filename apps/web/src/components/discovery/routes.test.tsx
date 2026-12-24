import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "reader" } } }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("@/components/social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/beta7/chrome", () => ({ Beta7Chrome: () => null }));
afterEach(() => vi.unstubAllGlobals());

function open(path: string, fixtures: Record<string, unknown> = {}) {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, window.location.origin);
    const routes = url.pathname.split("/").at(-1)!.split(",");
    const responses = routes.map((route) => {
      calls.push(route);
      return { result: { data: fixtures[route] ?? (
        route === "user.profile" ? { id: "reader", name: "Reader", username: "reader" }
        : route === "unique.notifications" ? { items: [], unreadCount: 0 } : []
      ) } };
    });
    return Response.json(url.searchParams.has("batch") ? responses : responses[0]);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { calls, user: userEvent.setup() };
}

it("keeps contact actions explicit and private lists separate from the roster", async () => {
  const { calls, user } = open("/friends", {
    "social.friendsOverview": {
      friends: [{ user: { id: "alex", name: "Alex Rowan", username: "alex", image: null }, years: 0, daysUntilAnniversary: null }],
      incoming: [], outgoing: [], upcomingBirthdays: [], lists: [], birthdayReminders: false,
    },
  });
  expect(await screen.findByText("Alex Rowan")).toBeVisible();
  await user.click(screen.getByText("Private friend lists"));
  expect(await screen.findByLabelText("New list name")).toBeVisible();
  expect(screen.queryByText("Alex Rowan")).not.toBeInTheDocument();
  expect(calls).not.toContain("social.removeFriend");
});

it("retains a typed Ask draft when moving through the inbox and sent views", async () => {
  const { calls, user } = open("/ask");
  await user.click(await screen.findByRole("button", { name: "Ask someone" }));
  await user.type(screen.getByRole("textbox", { name: "Your question" }), "What's your favorite book?");
  expect(calls).not.toContain("unique.mySentAsks");
  await user.click(screen.getByRole("button", { name: "Sent by you" }));
  expect(await screen.findByText("You have not asked anyone yet.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Ask someone" }));
  expect(screen.getByRole("textbox", { name: "Your question" })).toHaveValue("What's your favorite book?");
  expect(calls).not.toContain("unique.askUser");
});

it("reveals group matches only on the matching view without automatically subscribing", async () => {
  const { calls, user } = open("/common-ground", {
    "extras.commonGround": { people: [], events: [], discussions: [], needsInterests: false, groups: [
      { conversationId: "nature", type: "channel", name: "Nature club", shared: [], memberCount: 2 },
    ] },
    "extras.discoverPeople": { people: [] }, "unique.commonGround2": { people: [] },
  });
  expect(await screen.findByRole("button", { name: "Groups & channels" })).toBeVisible();
  expect(screen.queryByText("Nature club")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Groups & channels" }));
  expect(await screen.findByText("Nature club")).toBeVisible();
  expect(calls).not.toContain("chat.subscribe");
});

it("loads archived questions on demand and retains the date-specific detail link", async () => {
  const { calls, user } = open("/daily", {
    "unique.dailyToday": { question: null },
    "unique.dailyArchive": { items: [{ id: "dec", text: "Which trail?", scheduledFor: "2026-12-01", answerCount: 0 }] },
    "unique.dailyArchiveQuestion": { question: { text: "Which trail?", scheduledFor: "2026-12-01" }, answers: [], answerCount: 0 },
  });
  expect(await screen.findByText("No question today yet")).toBeVisible();
  expect(calls).not.toContain("unique.dailyArchive");
  await user.click(screen.getByRole("button", { name: "Archive" }));
  await user.click(await screen.findByRole("button", { name: /Which trail/ }));
  expect(await screen.findByRole("heading", { name: "Which trail?" })).toBeVisible();
  expect(calls).not.toContain("unique.dailyAnswer");
});

it("cancels a local region edit without saving or changing the visible feed", async () => {
  const { calls, user } = open("/local", { "extras.localFeed": { region: "Warmia", items: [], nextCursor: null } });
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.clear(screen.getByRole("textbox", { name: "Your region" }));
  await user.type(screen.getByRole("textbox", { name: "Your region" }), "Berlin");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Region: Warmia")).toBeVisible();
  expect(screen.queryByDisplayValue("Berlin")).not.toBeInTheDocument();
  expect(calls).not.toContain("extras.setRegion");
});

it("shows author-only feed rules and does not delete on the first click", async () => {
  const { calls, user } = open("/feeds", { "extras.listCustomFeeds": { items: [
    { id: "art", name: "Art shelf", hashtags: [], words: [], authorIds: ["alex", "sam"] },
  ] } });
  expect(await screen.findByText("Authors: 2")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Delete feed" }));
  const dialog = screen.getByRole("dialog", { name: "Delete feed" });
  expect(within(dialog).getByText("Art shelf")).toBeVisible();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(calls).not.toContain("extras.deleteCustomFeed");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("never loads the owner's private index for a shared-feed reader", async () => {
  const { calls } = open("/feeds?token=sample-link", { "extras.getSharedCustomFeed": { feed: { name: "Design feed", owner: { name: "Host" } }, items: [], nextCursor: null } });
  expect(await screen.findByText("Shared by Host")).toBeVisible();
  expect(calls).not.toContain("extras.listCustomFeeds");
  expect(screen.queryByRole("button", { name: "Delete feed" })).not.toBeInTheDocument();
});
