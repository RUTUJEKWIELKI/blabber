import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { trpc } from "@/utils/trpc";
import { ProfileHoverCard } from "./profile-hover-card";

async function renderPreview(followerCount: number | null = 0) {
  localStorage.setItem("incommon:language", "en");
  const client = new QueryClient();
  const key: readonly unknown[] = trpc.user.profile.queryKey({ userId: "u" });
  client.setQueryData(key, {
    id: "u", name: "Alex", username: "alex", postCount: 1234, followingCount: 42,
    followerCount, isSelf: false, isFollowing: false, followRequested: true,
  });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/"] }),
    routeTree: createRootRoute({
      component: () => (
        <ProfileHoverCard userId="u" name="Alex">
          <a href="/users/u">Author</a>
        </ProfileHoverCard>
      ),
    }),
  });
  render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>);
  const anchor = await screen.findByRole("link", { name: "Author" });
  vi.useFakeTimers();
  return anchor;
}

afterEach(() => vi.useRealTimers());

describe("profile previews", () => {
  it("supports keyboard focus, pending follow requests and hidden stats", async () => {
    const anchor = await renderPreview(null);
    act(() => anchor.focus());
    act(() => { vi.advanceTimersByTime(350); });
    const card = within(screen.getByRole("group", { name: "Alex — profile preview" }));
    expect(card.getByRole("button", { name: "Cancel follow request to Alex" })).toBeVisible();
    expect(card.getByText("1,234")).toBeVisible();
    expect(card.queryByText(/followers/)).not.toBeInTheDocument();
    fireEvent.keyDown(anchor, { key: "Escape" });
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(anchor).toHaveFocus();
  });

  it("cancels a pending preview on Escape and ignores touch entry", async () => {
    const anchor = await renderPreview();
    act(() => anchor.focus());
    fireEvent.keyDown(anchor, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(350); });
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    fireEvent.pointerEnter(anchor, { pointerType: "touch" });
    act(() => { vi.advanceTimersByTime(350); });
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });

  it("shows a real zero count on mouse hover and closes after leaving", async () => {
    const anchor = await renderPreview(0);
    fireEvent.pointerEnter(anchor, { pointerType: "mouse" });
    act(() => { vi.advanceTimersByTime(350); });
    const card = within(screen.getByRole("group"));
    expect(card.getByText("followers")).toBeVisible();
    expect(card.getByText("0")).toBeVisible();
    fireEvent.pointerLeave(anchor, { pointerType: "mouse" });
    act(() => { vi.advanceTimersByTime(180); });
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });
});
