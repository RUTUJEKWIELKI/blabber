import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { formatDateTime } from "@/lib/format";
import { loadDictionary, translate } from "@/lib/i18n";
import { setLanguage } from "@/lib/preferences";
import { routeTree } from "@/routeTree.gen";
import { trpc } from "@/utils/trpc";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "reader" } } }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", username: "reader" } } }),
}));
vi.mock("@/lib/server-url", () => ({ getServerOrigin: () => "https://api.example.test" }));
vi.mock("@/components/social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/beta7/chrome", () => ({ Beta7Chrome: () => null }));

function openStatus(respond: (url: string) => Response) {
  setLanguage("pl");
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/health") || url === "https://api.example.test/") return respond(url);
    const methods = new URL(url, location.origin).pathname.split("/").at(-1)!.split(",");
    return Response.json(methods.map(() => ({ result: { data: [] } })));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/status"] }), context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setLanguage("en");
  localStorage.removeItem("incommon:language");
});

describe("server status", () => {
  it("offers a public status link when an HTTPS deployment is configured", async () => {
    vi.stubEnv("VITE_PUBLIC_STATUS_URL", "https://status.example.test");
    openStatus(() => Response.json({ status: "ok" }));
    expect(await screen.findByRole("link", { name: translate("pl", "status.publicPage") }))
      .toHaveAttribute("href", "https://status.example.test/");
  });

  it("never renders an unsafe public status link", async () => {
    vi.stubEnv("VITE_PUBLIC_STATUS_URL", "https://user:password@status.example.test");
    openStatus(() => Response.json({ status: "ok" }));
    await screen.findByText(translate("pl", "beta7.statusOk"));
    expect(screen.queryByRole("link", { name: translate("pl", "status.publicPage") })).toBeNull();
  });

  it("relabels live health data and dates after a language change, then retries safely", async () => {
    const user = userEvent.setup();
    const timestamp = "2026-05-01T22:10:00.000Z";
    let available = true;
    openStatus(() => {
      if (!available) throw new Error("network details");
      return Response.json({
        status: "degraded", timestamp,
        services: { database: "ok", redis: "error", storage: "not_configured", jobs: "ok", jobsPending: 2, jobsFailed: 0 },
      });
    });
    expect(await screen.findByText(translate("pl", "beta7.statusDegraded"))).toBeVisible();
    expect(screen.getByText(formatDateTime(timestamp, "pl"))).toBeVisible();
    expect(screen.getByText(translate("pl", "beta7.statusRedis"))).toBeVisible();
    expect(screen.getByText(translate("pl", "beta7.statusNotConfigured"))).toBeVisible();
    expect(screen.getByText("https://api.example.test/health")).toBeVisible();
    await act(async () => { setLanguage("uk"); await loadDictionary("uk"); });
    expect(screen.getByText(translate("uk", "beta7.statusRedis"))).toBeVisible();
    expect(screen.getByText(formatDateTime(timestamp, "uk"))).toBeVisible();
    available = false;
    await user.click(screen.getByRole("button", { name: translate("uk", "status.refresh") }));
    expect(await screen.findByText(translate("uk", "status.unreachable"))).toBeVisible();
    expect(screen.queryByText("network details")).toBeNull();
    available = true;
    await user.click(screen.getByRole("button", { name: translate("uk", "status.refresh") }));
    expect(await screen.findByText(translate("uk", "beta7.statusDegraded"))).toBeVisible();
  });

  it("keeps the legacy root fallback and leaves unreported services out", async () => {
    openStatus((url) => new Response("OK", { status: url.endsWith("/health") ? 404 : 200 }));
    expect(await screen.findByText(translate("pl", "beta7.statusOk"))).toBeVisible();
    expect(screen.queryByText(translate("pl", "beta7.statusServices"))).toBeNull();
    expect(screen.getByText("https://api.example.test/")).toBeVisible();
    expect(screen.getByRole("link", { name: translate("pl", "beta7.navHelp") })).toHaveAttribute("href", "/help");
  });
});
