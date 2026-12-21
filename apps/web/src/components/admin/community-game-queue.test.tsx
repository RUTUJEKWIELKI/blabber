import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { communityGameReviewCopy } from "@/lib/i18n/community-game-review";
import { setLanguage, SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { CommunityGameQueue } from "./community-game-queue";

type Status = "pending" | "approved" | "rejected" | "removed";
type Group = "pending" | "approved";
type Input = { id: string; decision: "approve" | "reject" | "remove" };
const fixture = vi.hoisted(() => ({ queue: vi.fn(), review: vi.fn() }));

vi.mock("@/utils/trpc", () => ({
  trpc: { communityGames: {
    pathFilter: () => ({ queryKey: ["communityGames"] }),
    queue: { infiniteQueryOptions: ({ status }: { status: Group }, options: object) => ({
      ...options, queryKey: ["communityGames", "queue", status], initialPageParam: undefined,
      queryFn: ({ pageParam }: { pageParam?: string }) => fixture.queue(status, pageParam),
    }) },
    review: { mutationOptions: (options: object) => ({ ...options, mutationFn: fixture.review }) },
  } },
}));

const game = (id: string, title: string, ownerId = "publisher", status: Status = "pending") => ({
  id, title, ownerId, status, description: "Match each tile to clear the board.",
  createdAt: "2026-03-19T10:00:00.000Z", url: "https://studio.publisher.games/match", host: "studio.publisher.games",
});
let rows: ReturnType<typeof game>[];
let client: QueryClient;
beforeEach(() => {
  setLanguage("en");
  rows = [game("a", "One more tile"), game("b", "My game", "staff"), game("c", "Orbit", "artist", "approved")];
  fixture.queue.mockReset().mockImplementation(async (status: Group) => ({
    items: rows.filter(item => item.status === status), nextCursor: null,
  }));
  fixture.review.mockReset().mockImplementation(async ({ id, decision }: Input) => {
    const row = rows.find(item => item.id === id)!;
    row.status = ({ approve: "approved", reject: "rejected", remove: "removed" } as const)[decision];
    return { id, status: row.status };
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
});
afterEach(() => { client.clear(); setLanguage("en"); });
function start() {
  render(<QueryClientProvider client={client}><I18nProvider><CommunityGameQueue viewerId="staff" /></I18nProvider></QueryClientProvider>);
  return userEvent.setup();
}

describe("community game moderation", () => {
  it("shows the destination, never mounts a link or remote preview on load, and never offers self-approval", async () => {
    start();
    const mine = await screen.findByRole("group", { name: "My game" });
    expect(within(mine).queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(within(mine).getByText("Another moderator must approve your game.")).toBeVisible();
    expect(within(mine).getByRole("button", { name: "Reject" })).toBeVisible();
    expect(screen.getAllByText("studio.publisher.games")).toHaveLength(2);
    expect(document.querySelector("iframe, object, embed, img, a[href]")).toBeNull();
    expect(fixture.review).not.toHaveBeenCalled();
  });

  it("moves an approved submission into the published list and requires a second click before removal", async () => {
    const user = start();
    const pending = await screen.findByRole("group", { name: "One more tile" });
    await user.click(within(pending).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(pending).not.toBeInTheDocument());
    expect(fixture.review.mock.calls[0]?.[0]).toEqual({ id: "a", decision: "approve" });
    await user.click(screen.getByRole("button", { name: "Published" }));
    const published = await screen.findByRole("group", { name: "One more tile" });
    await user.click(within(published).getByRole("button", { name: "Remove from arcade" }));
    expect(fixture.review).toHaveBeenCalledTimes(1);
    await user.click(within(published).getByRole("button", { name: "Confirm?" }));
    await waitFor(() => expect(published).not.toBeInTheDocument());
    expect(fixture.review.mock.calls[1]?.[0]).toEqual({ id: "a", decision: "remove" });
  });

  it("keeps a rejection uncommitted if the reviewer changes their mind", async () => {
    const user = start();
    const target = await screen.findByRole("group", { name: "One more tile" });
    await user.click(within(target).getByRole("button", { name: "Reject" }));
    await user.tab();
    expect(fixture.review).not.toHaveBeenCalled();
    await user.click(within(target).getByRole("button", { name: "Reject" }));
    await user.click(within(target).getByRole("button", { name: "Confirm?" }));
    await waitFor(() => expect(target).not.toBeInTheDocument());
    expect(fixture.review.mock.calls[0]?.[0]).toEqual({ id: "a", decision: "reject" });
  });

  it("cannot approve or open a stale destination when its stored host no longer matches", async () => {
    rows[0]!.host = "incommon.rocks";
    start();
    const target = await screen.findByRole("group", { name: "One more tile" });
    expect(within(target).getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Open game: One more tile" })).not.toBeInTheDocument();
    expect(within(target).getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("loads additional queue pages only on request", async () => {
    fixture.queue.mockImplementation(async (_status: Group, cursor?: string) =>
      cursor ? { items: [rows[1]], nextCursor: null } : { items: [rows[0]], nextCursor: "a" });
    const user = start();
    expect(await screen.findByRole("group", { name: "One more tile" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "My game" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more games" }));
    expect(await screen.findByRole("group", { name: "My game" })).toBeVisible();
    expect(fixture.queue).toHaveBeenCalledWith("pending", "a");
    expect(screen.queryByRole("button", { name: "Load more games" })).not.toBeInTheDocument();
  });

  it("provides all review labels for every supported language and renders Polish", async () => {
    expect(Object.keys(communityGameReviewCopy).sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
    for (const labels of Object.values(communityGameReviewCopy)) expect(labels.every(label => label.trim())).toBe(true);
    setLanguage("pl"); start();
    expect(await screen.findByRole("button", { name: "Zatwierdź" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Opublikowane" })).toBeVisible();
  });
});
