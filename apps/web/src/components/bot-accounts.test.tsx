import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { titleKeyForPath } from "@/lib/route-transition";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const auth = vi.hoisted(() => ({ viewer: "operator", live: "operator" }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: auth.live } } }) },
  getSessionCached: async () => ({ data: { user: { id: auth.viewer, username: auth.viewer === "operator" ? "sky" : auth.viewer } } }),
}));
vi.mock("@/lib/server-url", () => ({ getServerOrigin: () => "https://api.example.test" }));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./beta7/chrome", () => ({ Beta7Chrome: () => null }));
vi.mock("./BotChat", () => ({
  BotChat: ({ botId, viewerId, owner }: { botId: string; viewerId: string; owner: boolean }) => (
    <output data-testid="bot-chat">{JSON.stringify([botId, viewerId, owner])}</output>
  ),
}));

const id = "cabcdefg12345678901234567";
const expiry = "2099-01-01T00:00:00.000Z";
const token = "ibdm_" + "x".repeat(43);

function open(path: string, { admin = true, enabled = true, empty = false, missing = false } = {}) {
  localStorage.setItem("incommon:language", "en");
  const user = userEvent.setup();
  const writes: [string, unknown][] = [];
  const calls: string[] = [];
  const bot = {
    id, handle: "forecast", name: "Forecast", bio: "Weather updates", enabled,
    createdAt: "2026-01-01T00:00:00.000Z",
    owner: { id: "operator", username: "sky", name: "Sky", email: "private@example.test" },
    canManage: auth.viewer === "operator",
    tokenExpiresAt: enabled ? expiry as string | null : null,
  };

  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, location.origin);
    if (pathname.startsWith("/api/bots/")) return Response.json({ tokens: [] });
    const input = JSON.parse(String(init?.body ?? searchParams.get("input") ?? "{}"));
    const results = pathname.split("/").at(-1)!.split(",").map((method, index) => {
      const arg = input[index];
      calls.push(method);
      if (init?.method === "POST") writes.push([method, arg]);
      let data: unknown = [];
      switch (method) {
        case "user.profile": data = { id: auth.viewer, isPrivate: false }; break;
        case "botAccount.permissions": data = { canCreate: admin, limit: 10 }; break;
        case "botAccount.list": data = empty ? [] : [bot]; break;
        case "botAccount.get": data = missing ? null : bot; break;
        case "botAccount.create": empty = false; Object.assign(bot, arg, { enabled: false }); data = bot; break;
        case "botAccount.update": Object.assign(bot, arg); data = bot; break;
        case "botAccount.setEnabled": bot.enabled = arg.enabled; data = bot; break;
        case "botAccount.issueToken": bot.tokenExpiresAt = expiry; data = { token, expiresAt: expiry }; break;
        case "botAccount.revokeToken": bot.tokenExpiresAt = null; data = { revoked: true }; break;
      }
      return { result: { data } };
    });
    return Response.json(results);
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { calls, writes, user, queryClient };
}

afterEach(() => {
  auth.viewer = auth.live = "operator";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("incommon:language");
});

async function manager() {
  const panel = within(await screen.findByRole("region", { name: "Bot accounts" }));
  return {
    ...panel,
    async action(name: string) {
      const button = await panel.findByRole("button", { name });
      await waitFor(() => expect(button).toBeEnabled());
      return button;
    },
  };
}

describe("bot accounts", () => {
  it("creates a disabled bot, edits only name/bio, and confirms publishing and disabling", async () => {
    const { user, writes } = open("/developers", { enabled: false, empty: true });
    const panel = await manager();
    await user.click(await panel.action("New bot"));
    await user.type(panel.getByRole("textbox", { name: /Bot handle/ }), "Forecast");
    await user.type(panel.getByRole("textbox", { name: "Display name" }), "Forecast");
    await user.click(await panel.action("Create disabled bot"));
    expect(await panel.findByText("Disabled")).toBeVisible();
    expect(writes).toEqual([["botAccount.create", { handle: "forecast", name: "Forecast", bio: "" }]]);
    expect(panel.getByRole("link", { name: "Forecast" })).toHaveAttribute("href", "/bots/" + id);
    await user.click(await panel.action("Manage @forecast"));
    expect(panel.getByRole("textbox", { name: /Bot handle/ })).toHaveAttribute("readonly");
    expect(panel.queryByRole("button", { name: "Create inbox token" })).toBeNull();
    await user.type(panel.getByRole("textbox", { name: /Bio/ }), "Weather");
    await user.click(await panel.action("Save"));
    await user.click(await panel.action("Manage @forecast"));
    expect(writes.at(-1)).toEqual(["botAccount.update", { id, name: "Forecast", bio: "Weather" }]);
    await user.click(await panel.action("Enable bot"));
    expect(panel.getByRole("alert")).toHaveTextContent("@forecast");
    expect(writes).toHaveLength(2);
    await user.click(await panel.action("Enable bot"));
    expect(await panel.findByText("Enabled")).toBeVisible();
    await user.click(await panel.action("Disable bot"));
    await user.click(await panel.action("Cancel"));
    expect(writes).toHaveLength(3);
    await user.click(await panel.action("Disable bot"));
    await user.click(await panel.action("Disable bot"));
    expect(await panel.findByText("Disabled")).toBeVisible();
    expect(writes.slice(-2)).toEqual([
      ["botAccount.setEnabled", { id, enabled: true }],
      ["botAccount.setEnabled", { id, enabled: false }],
    ]);
  });

  it("keeps a replacement token out of caches, reveals it once and supports revocation", async () => {
    const { user, queryClient, writes } = open("/developers");
    const panel = await manager();
    await user.click(await panel.action("Manage @forecast"));
    await user.click(await panel.action("Replace inbox token"));
    expect(panel.getByRole("alert")).toHaveTextContent("stop working immediately");
    await user.click(await panel.action("Replace inbox token"));
    await user.click(await panel.action("Reveal token"));
    expect(panel.getByText(token)).toBeVisible();
    expect(JSON.stringify(queryClient.getQueriesData({}))).not.toContain(token);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    await user.click(await panel.action("Close"));
    expect(panel.queryByText(token)).toBeNull();
    await user.click(await panel.action("Revoke"));
    await user.click(await panel.action("Revoke"));
    expect(await panel.action("Create inbox token")).toBeVisible();
    expect(writes).toEqual([["botAccount.issueToken", { id }], ["botAccount.revokeToken", { id }]]);
  });

  it("shows a former admin only the actions to disable and revoke", async () => {
    const { user } = open("/developers", { admin: false });
    const panel = await manager();
    await user.click(await panel.action("Manage @forecast"));
    for (const name of ["New bot", "Save", "Replace inbox token", "Create inbox token"]) {
      expect(panel.queryByRole("button", { name })).toBeNull();
    }
    expect(await panel.action("Disable bot")).toBeVisible();
    expect(await panel.action("Revoke")).toBeVisible();
  });

  it("never opens another account’s management list", async () => {
    auth.live = "other";
    const { calls } = open("/developers");
    const panel = await manager();
    expect(await panel.findByRole("alert")).toBeVisible();
    expect(calls.filter((method) => method.startsWith("botAccount."))).toEqual([]);
  });

  it("labels the bot, shows just the public owner and copies only a clean profile URL", async () => {
    auth.viewer = auth.live = "reader";
    const { user } = open("/bots/" + id + "?private=not-for-sharing");
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    expect(titleKeyForPath("/bots/" + id)).toBe("botAccounts.pageTitle");
    expect(await screen.findByRole("heading", { name: "Forecast" })).toBeVisible();
    expect(screen.getByText("Bot")).toBeVisible();
    expect(screen.getByRole("link", { name: /Sky/ })).toHaveAttribute("href", "/users/operator");
    expect(screen.queryByText(/private@example/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Manage bot" })).toBeNull();
    expect(screen.getByTestId("bot-chat")).toHaveTextContent(JSON.stringify([id, "reader", false]));
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(copy).toHaveBeenCalledWith(location.origin + "/bots/" + id);
  });

  it("keeps disabled previews private and hides messaging and sharing", async () => {
    open("/bots/" + id, { enabled: false });
    expect(await screen.findByText(/Only you can see this preview/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Manage bot" })).toHaveAttribute("href", "/developers");
    expect(screen.queryByTestId("bot-chat")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
  });

  it("does not render a missing profile or mount its inbox", async () => {
    open("/bots/" + id, { missing: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.queryByText("Forecast")).toBeNull();
    expect(screen.queryByTestId("bot-chat")).toBeNull();
  });
});
