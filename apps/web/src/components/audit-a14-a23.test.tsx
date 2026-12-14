import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MINI_CHAT_EVENT, MINI_CHAT_STATE_EVENT } from "@/components/chat/chat-api";
import { FeedbackDialog } from "@/components/beta7/feedback-dialog";
import { PostComposer } from "@/components/post-composer";
import { I18nProvider } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const authMocks = vi.hoisted(() => ({
  useSession: vi.fn(),
  getSession: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: authMocks.useSession,
    getSession: authMocks.getSession,
    signOut: authMocks.signOut,
  },
  getSessionCached: (...args: unknown[]) => authMocks.getSession(...args),
}));

function makeSession() {
  return {
    data: {
      user: { id: "user-1", name: "Alex", email: "alex@example.test" },
      session: { id: "session-1", userId: "user-1" },
    },
  };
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
  window.localStorage.clear();
  window.localStorage.setItem("incommon:language", "en");
  authMocks.useSession.mockReturnValue({ data: null, isPending: false });
  authMocks.getSession.mockResolvedValue(makeSession());
  authMocks.signOut.mockReset();
});

describe("composer (A14/A15)", () => {
  function renderComposer() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <PostComposer currentUser={{ id: "user-1", name: "Alex" }} />
        </I18nProvider>
      </QueryClientProvider>,
    );
    return userEvent.setup();
  }

  it("shows a numeric x/limit counter and labelled icon actions", async () => {
    const user = renderComposer();
    const textarea = screen.getByLabelText("Write a post");
    await user.click(textarea);
    await user.type(textarea, "hello");
    expect(screen.getByText("5/280")).toBeInTheDocument();
    // Icon actions carry visible labels, not just tooltips.
    expect(screen.getByRole("button", { name: "Poll" })).toHaveTextContent("Poll");
    expect(screen.getByRole("button", { name: "Image" })).toHaveTextContent("Image");
  });

  it("Escape closes Options and returns focus to its button", async () => {
    const user = renderComposer();
    const options = screen.getByRole("button", { name: /Options/ });
    await user.click(options);
    expect(options).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Options" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(options).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("group", { name: "Options" })).not.toBeInTheDocument();
    expect(options).toHaveFocus();
  });

  it("fullscreen uses a 720px column with a visible close and keeps the draft", async () => {
    const user = renderComposer();
    const textarea = screen.getByLabelText("Write a post");
    await user.click(textarea);
    await user.type(textarea, "draft text");
    await user.click(screen.getByRole("button", { name: "Fullscreen editor" }));
    const column = document.querySelector(".max-w-\\[720px\\]");
    expect(column).not.toBeNull();
    const closeButtons = screen.getAllByRole("button", { name: "Exit fullscreen editor" });
    expect(closeButtons.length).toBeGreaterThanOrEqual(2);
    expect(textarea).toHaveValue("draft text");
    await user.click(closeButtons[0]!);
    await waitFor(() =>
      expect(document.querySelector(".max-w-\\[720px\\]")).toBeNull(),
    );
    expect(textarea).toHaveValue("draft text");
  });
});

describe("search (A21)", () => {
  it("has one tab system and no version jargon", async () => {
    renderAt("/search?q=hello");
    expect(await screen.findByRole("heading", { name: "Search" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("tablist")).toHaveLength(1));
    expect(screen.getByRole("tab", { name: "Communities" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Media" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Search 2.0");
  });
});

describe("notifications (A22)", () => {
  it("list comes first; the center is a collapsed disclosure below it", async () => {
    renderAt("/notifications");
    expect(
      await screen.findByRole("heading", { name: "Notifications" }),
    ).toBeInTheDocument();
    const filters = screen.getByRole("group", { name: "Filter notifications" });
    const centerToggle = await screen.findByRole("button", {
      name: /Notification center/,
    });
    expect(centerToggle).toHaveAttribute("aria-expanded", "false");
    expect(
      filters.compareDocumentPosition(centerToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("explore (A20)", () => {
  it("posts come before the catalog; tiles carry descriptions", async () => {
    renderAt("/explore");
    expect(await screen.findByRole("heading", { name: "Explore" })).toBeInTheDocument();
    const postsTabs = screen.getByRole("tablist", { name: "Explore posts" });
    const catalog = screen.getByRole("heading", { name: "More to explore" });
    expect(
      postsTabs.compareDocumentPosition(catalog) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByText("Meetups and happenings from the community."),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link").some((a) => a.getAttribute("href") === "/common")).toBe(true);
  });
});

describe("rail (A17) and mini-chat (A19)", () => {
  it("rail search is a real input on home and absent in messages", async () => {
    renderAt("/home");
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
    const railInput = screen.getByPlaceholderText("Search people or posts");
    expect(railInput.tagName).toBe("INPUT");
    cleanup();
    renderAt("/messages");
    expect(await screen.findByRole("heading", { name: "Messages" })).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Search people or posts")).toBeNull();
  });

  it("mini-chat actions reveal on hover/focus", async () => {
    renderAt("/home");
    expect(await screen.findByRole("heading", { name: "Home" })).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(
        new CustomEvent(MINI_CHAT_EVENT, { detail: { conversationId: "conv-1" } }),
      );
    });
    const close = await screen.findByRole("button", { name: "Close" });
    expect(close.className).toContain("opacity-0");
    expect(close.className).toContain("group-hover:opacity-100");
    expect(close.className).toContain("focus-visible:opacity-100");
  });

  it("feedback button moves out of the mini-chat's way", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <FeedbackDialog />
        </I18nProvider>
      </QueryClientProvider>,
    );
    const button = screen.getByRole("button", { name: /Feedback/ });
    expect(button.className).not.toContain("md:right-[26rem]");
    act(() => {
      window.dispatchEvent(
        new CustomEvent(MINI_CHAT_STATE_EVENT, { detail: { open: true } }),
      );
    });
    expect(button.className).toContain("md:right-[26rem]");
  });
});
