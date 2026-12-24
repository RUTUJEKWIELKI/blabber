import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { profileShareUrl } from "@/lib/share";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";
import { ProfileBanner } from "./profile-banner";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "me", name: "Alex", username: "alex", bio: "Private account biography", email: "private@example.test" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));

// Keep the real route, query keys, profile sections and disclosure controls.
// Only the session, shell and HTTP responses are fixtures.
function openProfile(path: string, language = "en", options: { username?: string | null; isPrivate?: boolean; verified?: boolean; pauseProfile?: Promise<void>; pauseMeta?: Promise<void>; profileMeta?: Record<string, unknown> } = {}) {
  window.localStorage.setItem("incommon:language", language);
  const calls: string[] = [];
  let requested = false;
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    const input = JSON.parse(searchParams.get("input") ?? "{}");
    if (pathname.split("/").at(-1)?.split(",").includes("user.profile")) await options.pauseProfile;
    if (pathname.split("/").at(-1)?.split(",").includes("social.profileMeta")) await options.pauseMeta;
    const results = pathname.split("/").at(-1)!.split(",").map((method, i) => {
      calls.push(input[i]?.previewAsOther ? method + ":preview" : method);
      const isOwner = input[i]?.userId === "me";
      const isSelf = isOwner && !input[i]?.previewAsOther;
      let data: unknown = [];
      if (method === "beta.verificationRequestStatus") data = { status: requested ? "pending" : "none" };
      if (method === "beta.requestVerification") { requested = true; data = { submitted: true }; }
      if (method === "user.profile") {
        data = {
          id: isOwner ? "me" : "other",
          name: isOwner ? "Alex" : "Sam",
          username: options.username === undefined ? (isOwner ? "alex" : "sam") : options.username,
          isPrivate: options.isPrivate ?? false,
          verified: options.verified ?? false,
          joinedAt: "2026-03-19T13:00:00Z",
          isSelf,
          isFollowing: false,
          postCount: 6,
          followingCount: 2,
          followerCount: isSelf ? 3 : null,
          email: isSelf ? "private@example.test" : null,
          bio: "Loves photography",
        };
      }
      if (method === "social.profileMeta") {
        data = { badges: [], featuredMedia: [], interests: [], guestbookEnabled: true, guestbook: [], ...options.profileMeta };
      }
      if (method === "user.followers") {
        const second = input[i].offset > 0;
        data = { items: [{ id: "fan", name: second ? "Second fan" : "First fan", isSelf: true }], nextOffset: second ? null : 20 };
      }
      if (method === "user.following" || method === "post.list" || method === "social.listHighlights") {
        data = { items: [], nextOffset: null, nextCursor: null };
      }
      return { result: { data } };
    });
    return Response.json(results);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { calls, router, user: userEvent.setup() };
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.removeItem("incommon:language");
});

describe("profile pages", () => {
  it("only shows populated notebook fields and opens a complete, keyboard-dismissable photo", async () => {
    const { user } = openProfile("/profile/other", "en", { profileMeta: {
      aboutMe: "I build birdhouses.", interestsSection: false, interests: ["music"],
      featuredMedia: ["/fixtures/portrait.webp"], guestbookEnabled: false,
    } });
    expect(await screen.findByText("I build birdhouses.")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Interests" })).not.toBeInTheDocument();
    expect(screen.queryByText("Guestbook")).not.toBeInTheDocument();
    const gallery = screen.getByRole("region", { name: "Featured media" });
    const opener = within(gallery).getByRole("button", { name: "Photo 1" });
    await user.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Featured media · Photo 1" });
    expect(within(dialog).getByRole("img", { name: "Photo 1" })).toHaveAttribute("src", "/fixtures/portrait.webp");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it("keeps an open Ask draft when slow profile metadata adds its neighbouring Guestbook", async () => {
    let finish!: () => void;
    const paused = new Promise<void>(resolve => { finish = resolve; });
    const { user } = openProfile("/profile/other", "en", { pauseMeta: paused });
    try {
      await user.click(await screen.findByText("Ask Me"));
      const input = screen.getByRole("textbox", { name: "Your question" });
      await user.type(input, "Where do you sketch outdoors?");
      finish();
      await screen.findByText("Guestbook");
      expect(screen.getByRole("textbox", { name: "Your question" })).toBe(input);
      expect(input).toHaveValue("Where do you sketch outdoors?");
    } finally { finish(); }
  });

  it("ties the activity shortcut to its heading and never offers bookmark tools in visitor preview", async () => {
    const { user } = openProfile("/profile");
    const jump = await screen.findByRole("link", { name: "Profile content" });
    expect(jump).toHaveAttribute("href", "#profile-content");
    expect(screen.getByRole("heading", { name: "Profile content" })).toHaveAttribute("id", "profile-content");
    await user.click(screen.getByRole("tab", { name: "Bookmarks" }));
    expect(await screen.findByRole("link", { name: "Organize bookmarks" })).toHaveAttribute("href", "/bookmarks");
    await user.click(await screen.findByRole("button", { name: "View as someone else" }));
    await screen.findByRole("button", { name: "View as someone else", pressed: true });
    expect(screen.queryByRole("tab", { name: "Bookmarks" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Organize bookmarks" })).not.toBeInTheDocument();
    await user.click(await screen.findByText("Ask Me"));
    expect(screen.queryByRole("textbox", { name: "Your question" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Inbox" })).not.toBeInTheDocument();
  });

  it.each(["/profile/other", "/users/other"])("uses the same gated viewer profile at %s", async (path) => {
    const { router } = openProfile(path);
    expect(await screen.findByRole("heading", { name: "Sam" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/profile/other");
    expect(screen.queryByRole("link", { name: "Edit profile" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
    expect(screen.queryByText("private@example.test")).not.toBeInTheDocument();
  });

  it("keeps the legacy owner shortcut working and shows the stable ID", async () => {
    const { router } = openProfile("/profile");
    expect(await screen.findByRole("heading", { name: "Alex" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/profile/me");
  });

  it("keeps the identity, share action and edit destination together on the owner page", async () => {
    const { user } = openProfile("/profile");
    const header = (await screen.findByText("@alex")).closest("header")!;
    expect(within(header).getByRole("heading", { name: "Alex" })).toBeVisible();
    expect(within(header).getByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/settings?section=profile");
    const share = within(header).getByRole("button", { name: /share.*Alex/i });
    await user.click(share);
    expect(share).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("dialog", { name: "Share profile" })).toBeVisible();
  });

  it("requests a review from private profile details without displaying a verified label", async () => {
    const { user, calls } = openProfile("/profile");
    await user.click(await screen.findByText("Profile details"));
    await user.click(await screen.findByRole("button", { name: "Request verification" }));
    expect(await screen.findByText("Verification request pending")).toBeVisible();
    expect(screen.queryByText("Verified by incommon")).not.toBeInTheDocument();
    expect(calls.filter(method => method === "beta.requestVerification")).toHaveLength(1);
  });

  it("attributes the verification label to incommon on a visitor's view", async () => {
    const { calls } = openProfile("/users/other", "pl", { verified: true });
    expect(await screen.findByText("Konto zweryfikowane przez incommon")).toBeVisible();
    expect(calls).not.toContain("beta.verificationRequestStatus");
  });

  it("does not offer public sharing or expose the session biography in share controls before privacy is confirmed", async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const { user } = openProfile("/profile/me", "en", { pauseProfile: pending, isPrivate: true });
    try {
      await user.click(await screen.findByRole("button", { name: /share.*Alex/i }));
      const share = within(await screen.findByRole("dialog", { name: "Share profile" }));
      expect(share.getByText(new URL("/profile/me", window.location.origin).href)).toBeVisible();
      expect(share.queryByText("Private account biography")).not.toBeInTheDocument();
      expect(share.queryByRole("button", { name: "Embed on your website" })).not.toBeInTheDocument();
    } finally { finish(); }
  });

  it("copies the public username URL from the share menu and the QR dialog", async () => {
    const { user } = openProfile("/profile");
    const publicUrl = profileShareUrl("alex");
    await user.click(await screen.findByRole("button", { name: /share.*Alex/i }));
    const share = within(await screen.findByRole("dialog", { name: "Share profile" }));
    expect(share.getByText(publicUrl)).toBeVisible();
    expect(share.getByRole("button", { name: "Embed on your website" })).toBeVisible();
    await user.click(share.getByRole("button", { name: "Copy link" }));
    expect(await navigator.clipboard.readText()).toBe(publicUrl);
    await user.click(share.getByRole("button", { name: "Close share dialog" }));

    await user.click(await screen.findByRole("button", { name: "Profile QR" }));
    const qr = within(await screen.findByRole("dialog", { name: "Alex on incommon" }));
    expect(qr.getByRole("img", { name: "Alex on incommon" })).toBeVisible();
    expect(qr.getByRole("textbox", { name: "Share link" })).toHaveValue(publicUrl);
    await user.click(qr.getByRole("button", { name: "Copy link" }));
    expect(qr.getByRole("status")).toHaveTextContent("Link copied");
    expect(await navigator.clipboard.readText()).toBe(publicUrl);
  });

  it.each([
    { kind: "private account", username: "alex", isPrivate: true },
    { kind: "account without a username", username: null, isPrivate: false },
  ])("shares only the protected profile URL for a $kind", async ({ username, isPrivate }) => {
    const { user } = openProfile("/profile", "en", { username, isPrivate });
    const inAppUrl = new URL("/profile/me", window.location.origin).href;
    await user.click(await screen.findByRole("button", { name: /share.*Alex/i }));
    const share = within(await screen.findByRole("dialog", { name: "Share profile" }));
    expect(share.getByText(inAppUrl)).toBeVisible();
    expect(share.getByRole("note")).toHaveTextContent(/not public/);
    expect(share.queryByText("Loves photography")).not.toBeInTheDocument();
    expect(share.queryByRole("button", { name: "Embed on your website" })).not.toBeInTheDocument();
    await user.click(share.getByRole("button", { name: "Close share dialog" }));

    await user.click(await screen.findByRole("button", { name: "Profile QR" }));
    const qr = within(await screen.findByRole("dialog", { name: "Alex on incommon" }));
    expect(qr.getByRole("note")).toHaveTextContent(/not public/);
    const link = qr.getByRole("textbox", { name: "Share link" });
    expect(link).toHaveValue(inAppUrl);
    expect(link).toHaveAttribute("readonly");
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    try {
      await user.click(qr.getByRole("button", { name: "Copy link" }));
      expect(await qr.findByText(/copy it manually/)).toBeVisible();
      expect(link).toHaveValue(inAppUrl);
    } finally {
      clipboard.mockRestore();
    }
  });

  it("uses a full second-person sentence for an empty following list in Polish", async () => {
    const { user } = openProfile("/profile", "pl");
    await user.click(await screen.findByRole("button", { name: /Obserwowani/ }));
    expect(await screen.findByText("Jeszcze nikogo nie obserwujesz.")).toBeVisible();
  });

  it("keeps contact details behind a disclosure and resets private panels in visitor preview", async () => {
    const { user, calls } = openProfile("/profile");
    await screen.findByText("Loves photography");
    const details = screen.getByText("Profile details").closest("details");
    expect(details).not.toHaveAttribute("open");
    await user.click(screen.getByText("Profile details"));
    expect(details).toHaveAttribute("open");
    expect(screen.getByText("private@example.test")).toBeVisible();

    expect(calls).not.toContain("user.followers");
    await user.click(screen.getByRole("button", { name: /Followers/ }));
    await screen.findByText("First fan");
    await user.click(screen.getByRole("button", { name: "Show more people" }));
    await screen.findByText("Second fan");
    await user.click(screen.getByRole("button", { name: /Following/ }));
    expect(screen.queryByText("Second fan")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Followers/ }));
    await screen.findByText("First fan");

    await user.click(screen.getByRole("tab", { name: "Bookmarks" }));
    await user.click(screen.getByRole("button", { name: "View as someone else" }));
    await screen.findByRole("button", { name: "View as someone else", pressed: true });
    expect(screen.queryByText("private@example.test")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Followers/ })).not.toBeInTheDocument();
    expect(screen.queryByText("First fan")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Bookmarks" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("Posts");
    expect(screen.queryByRole("button", { name: "Block" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit profile" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Following/ }));
    await screen.findByText("Alex is not following anyone yet.");
    expect(calls).toContain("user.following:preview");
  });

  it("supports roving focus and separates visitor actions from the content tabs", async () => {
    const { user } = openProfile("/users/other");
    const list = await screen.findByRole("tablist", { name: "Profile content" });
    expect(within(list).getAllByRole("tab")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: /Followers/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Message" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Block" })).toBeVisible();
    await user.click(await screen.findByText("Guestbook"));
    expect(screen.getByRole("textbox", { name: "Sign the guestbook" })).toBeVisible();
    await user.click(screen.getByText("Ask Me"));
    expect(screen.getByRole("textbox", { name: "Your question" })).toBeVisible();

    screen.getByRole("tab", { name: "Posts" }).focus();
    for (const [key, name] of [["ArrowRight", "Replies"], ["End", "Reposts"], ["ArrowRight", "Posts"], ["ArrowLeft", "Reposts"], ["Home", "Posts"]]) {
      await user.keyboard(`{${key}}`);
      expect(screen.getByRole("tab", { name, selected: true })).toHaveFocus();
    }
  });

  it("restores the chosen banner preset on load failure and retries a changed URL", () => {
    const { container, rerender } = render(<ProfileBanner bannerStyle="clay" bannerUrl="/missing.png" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("figure")).toHaveClass("bg-[#9A3B1E]");
    rerender(<ProfileBanner bannerStyle="clay" bannerUrl="/new.png" />);
    expect(container.querySelector("img")).toHaveAttribute("src", "/new.png");
  });
});
