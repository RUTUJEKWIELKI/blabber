import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const authMocks = vi.hoisted(() => ({
  useSession: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
  leaveViewerSession: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: authMocks.useSession,
    getSession: authMocks.getSession,
    signOut: authMocks.signOut,
  },
  getSessionCached: (...args: unknown[]) => authMocks.getSession(...args),
  leaveViewerSession: authMocks.leaveViewerSession,
}));

function makeSession(name: string, email = "person@example.test") {
  const data = {
    user: { id: "user-1", name, username: "alex_example", email },
    session: { id: "session-1", userId: "user-1" },
  };

  return { data };
}

function renderAt(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient, trpc },
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { router, user: userEvent.setup() };
}

beforeEach(() => {
  window.localStorage.setItem("incommon:language", "en");
  authMocks.useSession.mockReturnValue({ data: null, isPending: false });
  authMocks.getSession.mockResolvedValue({ data: null });
  authMocks.signOut.mockReset();
  authMocks.leaveViewerSession.mockReset();
});

describe("protected social pages", () => {
  it("social shell uses the shared brand wordmark", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    renderAt("/home");

    expect(await screen.findByRole("heading", { name: "The Common Room" })).toBeInTheDocument();
    const brandLink = await screen.findByRole("link", { name: "incommon" });
    expect(brandLink.querySelector(".brand-wordmark")).toBeInTheDocument();
    expect(brandLink).toHaveClass("min-h-11");
  });

  it("redirects signed-out visitors from protected pages to login", async () => {
    for (const path of ["/home", "/profile", "/profile/user-1", "/search", "/settings"]) {
      const { router } = renderAt(path);

      await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
      cleanup();
    }
  });

  it("announces the session check while a protected page is loading", async () => {
    let resolveSession!: (value: ReturnType<typeof makeSession>) => void;
    authMocks.getSession.mockReturnValue(
      new Promise<ReturnType<typeof makeSession>>((resolve) => {
        resolveSession = resolve;
      }),
    );
    renderAt("/home");

    expect(await screen.findByRole("status")).toHaveTextContent("Checking your session");
    resolveSession(makeSession("Alex"));
    expect(await screen.findByRole("heading", { name: "The Common Room" })).toBeInTheDocument();
  });

  it("offers a retry when the session check fails", async () => {
    authMocks.getSession.mockRejectedValueOnce(new Error("session unavailable"));
    authMocks.getSession.mockResolvedValueOnce(makeSession("Alex"));
    const { user } = renderAt("/home");

    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "The Common Room" })).toBeInTheDocument();
    expect(authMocks.getSession).toHaveBeenCalledTimes(2); // route guard fails once, then retries
  });

  it("retries a session response that contains an error", async () => {
    authMocks.getSession
      .mockResolvedValueOnce({ data: null, error: { message: "session unavailable" } })
      .mockResolvedValueOnce(makeSession("Alex"));
    const { user } = renderAt("/home");

    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "The Common Room" })).toBeInTheDocument();
    expect(authMocks.getSession).toHaveBeenCalledTimes(2); // route guard fails once, then retries
  });

  it("Home shows a post composer and feed tabs", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    renderAt("/home");

    expect(await screen.findByRole("heading", { name: "The Common Room" })).toBeInTheDocument();
    expect(screen.getByLabelText("Write a post")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "For you" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Following" })).toBeInTheDocument();
    expect(screen.getByText(/characters left/)).toBeInTheDocument();
  });

  it("Home switches to the following tab", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    const { user } = renderAt("/home");

    const followingTab = await screen.findByRole("tab", { name: "Following" });
    await user.click(followingTab);

    expect(followingTab).toHaveAttribute("aria-selected", "true");
  });

  it("Profile shows the signed-in user's name and initials for a one-word name", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    renderAt("/profile");

    expect(await screen.findByRole("heading", { name: "Profile" })).toBeInTheDocument();
    expect(screen.getAllByText("Alex").length).toBeGreaterThan(0);
    expect(screen.getByRole("img", { name: "Initials for Alex" })).toHaveTextContent("A");
    expect(screen.getByRole("link", { name: "Edit profile" })).toHaveAttribute(
      "href",
      "/settings?section=profile",
    );
  });

  it("Profile shows registration profile details when present", async () => {
    authMocks.getSession.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
          name: "Alex Example",
          email: "person@example.test",
          username: "alex_example",
          dateOfBirth: "1990-05-17",
          gender: "Female",
          phoneNumber: "+48 123 456 789",
          country: "Poland",
          city: "Warsaw",
          website: "https://example.com/alex",
          bio: "Hello from Warsaw",
        },
        session: { id: "session-1", userId: "user-1" },
      },
    });
    renderAt("/profile");

    const ownProfile = await screen.findByRole("region", { name: "Alex Example's profile" });
    expect(within(ownProfile).getByText("@alex_example")).toBeInTheDocument();
    expect(screen.getByText("Hello from Warsaw")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://example.com/alex" })).toHaveAttribute(
      "href",
      "https://example.com/alex",
    );
    expect(screen.getByText("Warsaw, Poland")).toBeInTheDocument();
    expect(screen.getByText("Female")).toBeInTheDocument();
    expect(screen.getByText("May 17, 1990")).toBeInTheDocument();
  });

  it("punctuation-only names use a readable initials fallback", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("!!!"));
    renderAt("/profile");

    expect(await screen.findByRole("img", { name: "Initials for !!!" })).toHaveTextContent("B");
  });

  it("social navigation links to Home, Search, Notifications, Messages, Bookmarks, and Profile", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    const { router, user } = renderAt("/home");

    const navigation = await screen.findByRole("navigation", { name: "Primary navigation" });
    const destinations = within(navigation)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));

    expect(destinations).toEqual(["/home", "/explore", "/search", "/notifications", "/messages", "/bookmarks", "/drafts", "/profile/user-1"]);
    await user.click(within(navigation).getByRole("link", { name: /^Profile$/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/profile/user-1"));
    expect(await screen.findByRole("button", { name: "Sign out" })).toBeVisible();
  });

  it("reports a failed sign-out and allows another attempt", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    authMocks.signOut
      .mockResolvedValueOnce({ data: null, error: { message: "Sign-out service unavailable" } })
      .mockImplementationOnce(({ fetchOptions }) => fetchOptions.onSuccess());
    const { router, user } = renderAt("/profile");

    const signOutButton = await screen.findByRole("button", { name: "Sign out" });
    await user.click(signOutButton);

    expect(await screen.findByText(/could not sign out/i)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/profile/user-1");
    expect(authMocks.leaveViewerSession).not.toHaveBeenCalled();
    await user.click(signOutButton);
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("disables sign-out while the request is pending", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    let completeSignOut!: () => void;
    authMocks.signOut.mockImplementationOnce(
      ({ fetchOptions }) =>
        new Promise((resolve) => {
          completeSignOut = () => {
            fetchOptions.onSuccess();
            resolve({ data: null, error: null });
          };
        }),
    );
    const { user } = renderAt("/profile");

    const signOutButton = await screen.findByRole("button", { name: "Sign out" });
    await user.click(signOutButton);
    expect(signOutButton).toBeDisabled();
    expect(authMocks.leaveViewerSession).not.toHaveBeenCalled();

    completeSignOut();
    await waitFor(() => expect(authMocks.leaveViewerSession).toHaveBeenCalledOnce());
  });

  it("sign-out clears the session and returns to the landing page", async () => {
    authMocks.getSession.mockResolvedValue(makeSession("Alex"));
    authMocks.signOut.mockImplementation(({ fetchOptions }) => fetchOptions.onSuccess());
    const { router, user } = renderAt("/profile");
    authMocks.leaveViewerSession.mockImplementationOnce(() => {
      expect(router.state.location.pathname).toBe("/profile/user-1");
    });

    await user.click(await screen.findByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(authMocks.signOut).toHaveBeenCalledOnce();
    expect(authMocks.leaveViewerSession).toHaveBeenCalledOnce();
  });
});
