import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { draftStorageKey, saveDraft } from "@/lib/drafts";
import { archiveLabels } from "@/lib/i18n/archive";
import { SUPPORTED_LANGUAGES, syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./post-card", () => ({
  PostCard: ({ post }: { post: { content: string } }) => <article>{post.content}</article>,
}));
vi.mock("./post-composer", () => ({
  PostComposer: ({ initialContent }: { initialContent: string }) => (
    <textarea aria-label="Draft editor" defaultValue={initialContent} />
  ),
}));

function renderArchive(path: "/drafts" | "/bookmarks") {
  const calls: Array<{ method: string; args: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    const input = JSON.parse(searchParams.get("input") ?? "{}");
    const results = pathname.split("/").at(-1)!.split(",").map((method, index) => {
      const args = (searchParams.has("batch") ? input[index] : input) ?? {};
      calls.push({ method, args });
      if (method === "safety.collections") {
        return { result: { data: [{ id: "garden", name: "Garden", count: 8 }] } };
      }
      if (method === "post.list") {
        const items = !args.scheduledOnly && (!args.query || args.query === "sakura")
          ? [{ id: "saved-post", content: "Growing sakura", createdAt: "2030-03-01T10:00:00Z" }]
          : [];
        return { result: { data: { items, nextCursor: null } } };
      }
      return { result: { data: [] } };
    });
    return Response.json(searchParams.has("batch") ? results : results[0]);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, user: userEvent.setup(), calls };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => vi.unstubAllGlobals());

it("searches only saved posts within the active collection and keeps the query out of URLs", async () => {
  const { router, user, calls } = renderArchive("/bookmarks");
  const search = await screen.findByRole("search", { name: "Search bookmarks" });
  const input = within(search).getByRole("searchbox");
  await user.click(await screen.findByRole("button", { name: /^Garden/ }));
  await user.type(input, "sakura");
  await waitFor(() => expect(calls).toContainEqual({
    method: "post.list",
    args: expect.objectContaining({ query: "sakura", bookmarkedOnly: true, collectionId: "garden" }),
  }));
  expect(screen.getByText("Growing sakura")).toBeVisible();
  expect(router.state.location.href).toBe("/bookmarks");
  expect(calls.filter(({ args }) => Boolean(args.query))).toHaveLength(1);
  await user.clear(input);
  await user.type(input, "missing");
  expect(await screen.findByRole("heading", { name: "No bookmarks match your search" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(input).toHaveValue("");
  expect(input).toHaveFocus();
  expect(await screen.findByText("Growing sakura")).toBeVisible();
  expect(screen.getByRole("button", { name: /^Garden/ })).toHaveAttribute("aria-pressed", "true");
});

it("filters drafts in place by text and title without unmounting an open draft editor", async () => {
  saveDraft(localStorage, draftStorageKey("reader"), { content: "Pocztówka z Łodzi", options: {} });
  saveDraft(localStorage, draftStorageKey("reader", "reply"), { content: "Travel plans", options: { articleTitle: "Mountain weekend" } });
  saveDraft(localStorage, draftStorageKey("other"), { content: "Do not show another account's draft", options: {} });
  const { router, user, calls } = renderArchive("/drafts");
  const search = within(await screen.findByRole("search", { name: "Search local drafts" })).getByRole("searchbox");
  await user.type(search, "lodzi pocztowka");
  expect(screen.getByText("Pocztówka z Łodzi")).toBeVisible();
  expect(screen.queryByText("Travel plans")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Edit & publish" }));
  const editor = screen.getByRole("textbox", { name: "Draft editor" });
  await user.type(editor, " with unsaved edits");
  await user.clear(search);
  await user.type(search, "mountain");
  expect(screen.getByRole("heading", { name: "Mountain weekend" })).toBeVisible();
  expect(editor).toHaveValue("Pocztówka z Łodzi with unsaved edits");
  expect(screen.queryByText(/another account's draft/)).toBeNull();
  expect(router.state.location.href).toBe("/drafts");
  expect(calls.filter(({ args }) => Boolean(args.query))).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "Close editor" }));
  expect(screen.queryByText("Pocztówka z Łodzi")).toBeNull();
  await user.clear(search);
  await user.type(search, "missing");
  expect(screen.getByText("No drafts match your search")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Clear search" }));
  expect(search).toHaveFocus();
  expect(screen.getByText("Pocztówka z Łodzi")).toBeVisible();
});

it("provides all archive labels in every supported language", () => {
  for (const language of SUPPORTED_LANGUAGES) {
    const labels = archiveLabels(language);
    expect(Object.values(labels)).toHaveLength(5);
    expect(Object.values(labels).every(value => value.trim().length > 0)).toBe(true);
    if (language !== "en") expect(labels.bookmarkSearch).not.toBe(archiveLabels("en").bookmarkSearch);
  }
});
