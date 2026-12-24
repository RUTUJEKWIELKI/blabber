import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isTaskViewPath } from "@/lib/feed-ui";
import { titleKeyForPath } from "@/lib/i18n";
import { navPageForPath } from "@/lib/navigation";
import { titleKeyForPath as transitionTitle } from "@/lib/route-transition";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: auth.signedIn ? { user: { id: "reader" } } : null }) },
  getSessionCached: async () => ({ data: auth.signedIn ? { user: { id: "reader", name: "Reader", username: "reader" } } : null }),
}));
vi.mock("@/lib/server-url", () => ({ getServerOrigin: () => "https://api.example.test" }));
vi.mock("./social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("./beta7/chrome", () => ({ Beta7Chrome: () => null }));

function openDevelopers(path = "/developers", appsEnabled = true) {
  const calls: string[] = [];
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/oauth/apps")) {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return appsEnabled ? Response.json({ apps: [] }) : new Response(null, { status: 404 });
    }
    if (url.includes("/api/bots/")) {
      calls.push(`${init?.method} ${url}`);
      return Response.json({ tokens: [] });
    }
    const methods = new URL(url, location.origin).pathname.split("/").at(-1)!.split(",");
    return Response.json(methods.map((method) => ({
      result: { data: method === "user.profile" ? { id: "reader", isPrivate: false } : [] },
    })));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, calls };
}

afterEach(() => {
  auth.signedIn = true;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem("incommon:language");
});

describe("developer settings", () => {
  it("uses the same navigation and title on direct load and client navigation", () => {
    expect(navPageForPath("/developers/")).toBe("developers");
    expect(titleKeyForPath("/developers/")).toBe("title.developers");
    expect(transitionTitle("/developers")).toBe("title.developers");
    expect(isTaskViewPath("/developers")).toBe(true);
    expect(isTaskViewPath("/developers-other")).toBe(false);
  });

  it("redirects signed-out visitors without requesting token metadata", async () => {
    auth.signedIn = false;
    const { router, calls } = openDevelopers();
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toMatchObject({ returnTo: "/developers" });
    expect(calls).toEqual([]);
  });

  it("opens OAuth registration on the Apps route without asking for bot tokens", async () => {
    const { calls } = openDevelopers("/apps");
    expect(await screen.findByRole("heading", { name: "OAuth apps", level: 1 })).toBeVisible();
    expect(await screen.findByRole("button", { name: "Register app" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "API reference" })).toHaveAttribute("href", "/docs/bot-oauth");
    expect(screen.getByText("No apps registered yet.")).toBeVisible();
    expect(screen.getByRole("heading", { name: /Registered apps.*0/ })).toBeVisible();
    expect(calls).toEqual(["GET https://api.example.test/api/oauth/apps"]);
    expect(navPageForPath("/apps")).toBe("apps");
    expect(titleKeyForPath("/apps")).toBe("botOAuth.title");
  });

  it("explains an unavailable deployment without offering registration", async () => {
    openDevelopers("/apps", false);
    expect(await screen.findByText("App registration is not available on this server.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Register app" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Developer settings" })).toHaveAttribute("href", "/developers");
  });

  it("keeps the Apps return destination without loading private app metadata before login", async () => {
    auth.signedIn = false;
    const { router, calls } = openDevelopers("/apps");
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toMatchObject({ returnTo: "/apps" });
    expect(calls).toEqual([]);
  });

  it("shows owner controls and copies only the configured API base URL", async () => {
    const user = userEvent.setup();
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const { calls } = openDevelopers();
    expect(await screen.findByRole("heading", { name: "Developer settings" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute("href", "/settings?section=account");
    expect(screen.getByRole("link", { name: /^OAuth apps$/ })).toHaveAttribute("href", "/apps");
    const panel = within(screen.getByRole("region", { name: "Bot API" }));
    expect(await panel.findByLabelText("Token name")).toBeVisible();
    const nav = within(screen.getByRole("navigation", { name: "Developer settings" }));
    for (const link of nav.getAllByRole("link")) {
      const href = link.getAttribute("href")!;
      if (href.startsWith("#")) expect(document.getElementById(href.slice(1))).not.toBeNull();
    }
    const api = within(screen.getByRole("complementary", { name: "API reference" }));
    expect(api.getByText("GET /me")).toBeVisible();
    expect(api.getByText("GET /posts")).toBeVisible();
    expect(api.getByText("POST /posts")).toBeVisible();
    const copy = api.getByRole("button", { name: "Copy base URL" });
    await user.click(copy);
    expect(clipboard).toHaveBeenCalledWith("https://api.example.test/api/bots/v1");
    expect(await api.findByText("Copied")).toBeVisible();
    clipboard.mockRejectedValueOnce(new Error("denied"));
    await user.click(copy);
    expect(await api.findByText(/Could not copy/)).toBeVisible();
    expect(api.getByText("https://api.example.test/api/bots/v1")).toBeVisible();
    expect(calls).toEqual(["GET https://api.example.test/api/bots/v1/tokens"]);
  });
});
