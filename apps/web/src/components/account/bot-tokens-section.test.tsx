import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trpc } from "@/utils/trpc";
import { routeTree } from "../../routeTree.gen";
import { BotTokensSection } from "./bot-tokens-section";

const auth = vi.hoisted(() => ({ id: "reader" }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: auth.id } } }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader" } } }),
}));
vi.mock("../social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("../beta7/chrome", () => ({ Beta7Chrome: () => null }));
vi.mock("./account-section", () => ({ AccountSecuritySection: () => null }));
vi.mock("./passkey-section", () => ({ PasskeySection: () => null }));
vi.mock("./trash-section", () => ({ TrashSection: () => null }));
vi.mock("../settings-sections", () => ({
  AccountSection: () => null, AppearanceSection: () => null, AuthorStatsSection: () => null,
  DiscoverySection: () => null, ProfileExtrasSection: () => null, SafetySection: () => null,
}));

const credential = {
  id: "example-id", name: "Calendar", scopes: ["posts:read"], expiresAt: "2030-01-01T00:00:00.000Z",
};
const token = "ibot_" + "x".repeat(43);
const api = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  auth.id = "reader";
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  api.mockReset();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.includes("/api/bots/v1/")) return api(url, init);
    return Promise.resolve(Response.json([{ result: { data: null } }]));
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("bot credentials", () => {
  it("creates and copies once through Settings → Account without caching the secret", async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    api.mockResolvedValueOnce(Response.json({ tokens: [] }))
      .mockResolvedValueOnce(Response.json({ token, credential }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ tokens: [credential] }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ["/settings?section=account"] }),
      context: { queryClient, trpc },
    });
    render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
    const panel = within(await screen.findByRole("region", { name: "Bot API" }));
    const submit = await panel.findByRole("button", { name: "Create token" });
    expect(submit).toBeDisabled();
    await user.type(panel.getByLabelText("Token name"), " Calendar ");
    const read = panel.getByLabelText("Read my public posts");
    expect(read).toBeChecked();
    expect(panel.getByLabelText("Publish publicly as me")).not.toBeChecked();
    await user.click(read);
    expect(submit).toBeDisabled();
    await user.click(read);
    await user.click(submit);
    await panel.findByText(token);
    expect(api).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/api\/bots\/v1\/tokens$/), expect.objectContaining({
      method: "POST", credentials: "include", cache: "no-store", redirect: "error",
      body: JSON.stringify({ name: "Calendar", scopes: ["posts:read"] }),
    }));
    expect(JSON.stringify([localStorage, sessionStorage, queryClient.getQueriesData({})])).not.toContain(token);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    await user.click(panel.getByRole("button", { name: "Copy" }));
    expect(copy).toHaveBeenCalledWith(token);
    await user.click(screen.getByRole("tab", { name: "Appearance" }));
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Account" }));
    await screen.findByText("Calendar");
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("still lets private accounts revoke after a named confirmation, and respects Cancel", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ tokens: [credential] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    render(<BotTokensSection ownerId="reader" isPrivate />);
    const revoke = await screen.findByRole("button", { name: "Revoke Calendar" });
    expect(screen.queryByRole("button", { name: "Create token" })).not.toBeInTheDocument();
    await user.click(revoke);
    expect(screen.getByRole("alert")).toHaveTextContent("Calendar");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Revoke Calendar" }));
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    await screen.findByText("No active bot tokens.");
    expect(api).toHaveBeenLastCalledWith(expect.stringMatching(/\/tokens\/example-id$/),
      expect.objectContaining({ method: "DELETE", credentials: "include" }));
  });

  it("reconciles an ambiguous creation failure via GET, never by retrying POST", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ tokens: [] })).mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ tokens: [credential] }));
    render(<BotTokensSection ownerId="reader" />);
    await user.type(await screen.findByLabelText("Token name"), "Calendar");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    await user.click(await screen.findByRole("button", { name: "Reload tokens" }));
    await screen.findByText("Calendar");
    expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "GET"]);
  });

  it("unmounts the one-time view when the signed-in user changes", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ tokens: [] }))
      .mockResolvedValueOnce(Response.json({ token, credential }, { status: 201 }));
    const { rerender } = render(<BotTokensSection ownerId="reader" />);
    await user.type(await screen.findByLabelText("Token name"), "Calendar");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    await screen.findByText(token);
    auth.id = "different";
    rerender(<BotTokensSection ownerId="reader" />);
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Authentication required");
  });
});
