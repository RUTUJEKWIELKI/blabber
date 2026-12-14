import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "@/components/command-palette";
import { EmptyState } from "@/components/empty-state";
import { FeedSkeleton, MessagesSkeleton, ProfileSkeleton } from "@/components/skeletons";
import { I18nProvider } from "@/lib/i18n";

beforeEach(() => {
  window.localStorage.setItem("incommon:language", "en");
});

function renderPalette(isAdmin = false) {
  const onClose = vi.fn();
  const rootRoute = createRootRoute({
    component: () => (
      <I18nProvider>
        <CommandPalette open onClose={onClose} isAdmin={isAdmin} />
      </I18nProvider>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { onClose, user: userEvent.setup() };
}

describe("command palette", () => {
  it("filters pages and supports arrow keys + Escape", async () => {
    const { onClose, user } = renderPalette();
    const input = await screen.findByRole("combobox", { name: "Command palette" });
    expect(screen.getByRole("option", { name: /Live/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Projects/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Admin/ })).not.toBeInTheDocument();

    await user.type(input, "daily");
    expect(screen.getByRole("option", { name: /Daily/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{ArrowDown}{ArrowUp}");
    expect(screen.getByRole("option", { name: /Daily/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("indexes every section once, incl. Stories and Groups (A24)", async () => {
    const { user } = renderPalette();
    const input = await screen.findByRole("combobox", { name: "Command palette" });
    for (const name of [/Stories/, /Groups & channels/, /Creator studio/, /Media/, /Personalize/, /Settings/]) {
      expect(screen.getAllByRole("option", { name })).toHaveLength(1);
    }
    // One header per group (Settings used to duplicate "Actions").
    expect(screen.getAllByRole("group", { name: "Actions" })).toHaveLength(1);
    expect(screen.getAllByRole("group", { name: "Pages" })).toHaveLength(1);
    await user.type(input, "zzzznope");
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(/zzzznope/),
    );
    expect(screen.getByRole("status")).toHaveTextContent(/Messages/);
  });

  it("shows the admin destination only for staff", async () => {
    renderPalette(true);
    expect(await screen.findByRole("option", { name: /Admin/ })).toBeInTheDocument();
  });
});

describe("empty states and skeletons", () => {
  it("renders an illustration, copy and action", () => {
    render(
      <I18nProvider>
        <EmptyState
          illustration="bell"
          title="Nothing here yet"
          body="When people interact with you, it shows up here."
          action={<button type="button">Find people</button>}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("heading", { name: "Nothing here yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Find people" })).toBeInTheDocument();
  });

  it("announces loading with localized status labels", () => {
    render(
      <I18nProvider>
        <FeedSkeleton />
        <MessagesSkeleton />
        <ProfileSkeleton />
      </I18nProvider>,
    );
    expect(screen.getByRole("status", { name: "Loading posts…" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading conversations…" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Loading profile…" })).toBeInTheDocument();
  });
});
