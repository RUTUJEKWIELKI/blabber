import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "reader" } } }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "current" } } }),
}));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./beta7/chrome", () => ({ Beta7Chrome: () => null }));
vi.mock("./account/account-section", () => ({ AccountSecuritySection: () => <div data-testid="account-security" /> }));
vi.mock("./account/passkey-section", () => ({ PasskeySection: () => <h2 id="settings-account-passkeys" tabIndex={-1} data-testid="account-passkeys">Passkeys</h2> }));
vi.mock("./account/trash-section", () => ({ TrashSection: () => null }));
vi.mock("./settings-sections", async (importOriginal) => {
  const { AuthorStatsSection } = await importOriginal<typeof import("./settings-sections")>();
  return {
    AuthorStatsSection, AccountSection: () => null, AppearanceSection: () => null,
    DiscoverySection: () => null, ProfileExtrasSection: () => null, SafetySection: () => null,
  };
});

beforeEach(() => {
  // The memory router calls native fragment scrolling; JSDOM has no layout implementation.
  Object.defineProperty(HTMLElement.prototype,"scrollIntoView",{configurable:true,value:vi.fn()});
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", async () => Response.json([{ result: { data: null } }]));
});
afterEach(() => { vi.unstubAllGlobals(); delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView; });

function openSettings(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  queryClient.setQueryData([...trpc.user.profile.queryKey({ userId: "reader" })], {
    id: "reader", name: "Reader", username: "current", bio: "Hello",
  });
  queryClient.setQueryData(trpc.safety.authorStats.queryKey(), [
    { date: "2026-03-01", posts: 0, likes: 1, followers: 0 },
    { date: "2026-03-02", posts: 2, likes: 4, followers: 3 },
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, user: userEvent.setup() };
}

describe("Settings navigation", () => {
  it("keeps the active tab, keyboard focus, URL and draft in sync", async () => {
    const { user, router } = openSettings("/settings?section=discovery");
    const discovery = await screen.findByRole("tab", { name: "Discovery", selected: true });
    expect(screen.getAllByRole("tab")).toHaveLength(6);
    expect(screen.getByRole("link", { name: "Back to profile" })).toHaveAttribute("href", "/profile/reader");
    discovery.focus();
    await user.keyboard("{Home}");
    const profile = await screen.findByRole("tab", { name: "Profile", selected: true });
    expect(profile).toHaveFocus();
    const name = screen.getByLabelText("Name");
    await user.type(name, " draft");
    await user.click(screen.getByRole("tab", { name: "Appearance" }));
    expect(await screen.findByRole("tabpanel", { name: "Appearance" })).toBeVisible();
    expect(router.state.location.search).toMatchObject({ section: "appearance" });
    await user.keyboard("{ArrowLeft}");
    expect(await screen.findByRole("tabpanel", { name: "Profile" })).toBeVisible();
    expect(name).toHaveValue("Reader draft");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(name).toHaveValue("Reader");
  });


  it("finds controls across sections and restores focus on repeated Enter without losing edits", async () => {
    const { user, router } = openSettings("/settings?section=profile");
    const name=await screen.findByLabelText("Name"); await user.clear(name);await user.type(name,"Edited locally");
    const find=screen.getByRole("searchbox",{name:"Search settings"});
    await user.type(find,"Passkeys");
    await user.click(await screen.findByRole("link",{name:/Passkeys Account/}));
    const passkeys=await screen.findByRole("heading",{name:"Passkeys"});
    expect(router.state.location.hash).toBe("settings-account-passkeys");
    await vi.waitFor(()=>expect(passkeys).toHaveFocus());
    await user.type(find,"Passkeys"); await user.keyboard("{Enter}");
    await vi.waitFor(()=>expect(passkeys).toHaveFocus());
    await user.click(screen.getByRole("tab",{name:"Profile"}));expect(name).toHaveValue("Edited locally");
    await user.type(find,"unknown-777");expect(screen.getByText("No matching settings. Try another word.")).toBeVisible();
    await user.keyboard("{Escape}");expect(find).toHaveValue("");
  });

  it("renders real activity totals and scales bars without inventing zero-day activity", async () => {
    openSettings("/settings?section=activity");
    const panel = await screen.findByRole("tabpanel", { name: "Activity" });
    const chart = within(panel).getByRole("img", { name: /2 posts.*5 likes.*3 followers/ });
    expect([...chart.querySelectorAll("rect")].map((bar) => bar.getAttribute("height")))
      .toEqual(["0", "25", "0", "50", "100", "75"]);
    expect(panel.querySelectorAll("time")).toHaveLength(2);
  });

  it("only mounts sensitive account tools on the Account tab", async () => {
    const { user } = openSettings("/settings?section=appearance");
    await screen.findByRole("tabpanel", { name: "Appearance" });
    expect(screen.queryByTestId("account-security")).not.toBeInTheDocument();
    expect(screen.queryByTestId("account-passkeys")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Account" }));
    const account = await screen.findByRole("tabpanel", { name: "Account" });
    expect(within(account).getByTestId("account-security")).toBeInTheDocument();
    expect(within(account).getByTestId("account-passkeys")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Appearance" }));
    await screen.findByRole("tabpanel", { name: "Appearance" });
    expect(screen.queryByTestId("account-security")).not.toBeInTheDocument();
    expect(screen.queryByTestId("account-passkeys")).not.toBeInTheDocument();
  });
});
