import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { syncAccountScope } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./beta7/chrome", () => ({ Beta7Chrome: () => null }));

function onboarding(pendingSave?: Promise<void>) {
  const calls: unknown[] = [];
  let saved: string[] = [];
  let denied = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    const methods = pathname.split("/").at(-1)!.split(",");
    if (pendingSave && methods.includes("unique.setMyInterests2")) await pendingSave;
    const inputs = JSON.parse(String(init?.body ?? searchParams.get("input") ?? "{}"));
    return Response.json(methods.map((method, index) => {
      const input = inputs[index];
      if (method === "unique.interestCatalog2") {
        return { result: { data: { all: ["gaming", "chess"], max: 16 } } };
      }
      if (method === "unique.myInterests2") return { result: { data: { slugs: saved, custom: [] } } };
      if (method === "unique.setMyInterests2") {
        calls.push([method, input]);
        saved = input.slugs;
        return { result: { data: { slugs: saved } } };
      }
      if (method === "user.suggestions") {
        calls.push([method, input]);
        if (denied) return { error: { message: "Unavailable", code: -32003, data: { code: "FORBIDDEN" } } };
        return { result: { data: [{ id: "lee", name: "Lee", isSelf: false, isFollowing: false }] } };
      }
      return { result: { data: [] } };
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const router = createRouter({
    routeTree, history: createMemoryHistory({ initialEntries: ["/onboarding"] }), context: { queryClient, trpc },
  });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { calls, user: userEvent.setup(), deny: () => { denied = true; } };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  syncAccountScope("reader");
});
afterEach(() => { vi.unstubAllGlobals(); });

const button = (name: string) => screen.findByRole("button", { name });

it("requests people only after saving and never sends interests to the suggestions endpoint", async () => {
  let finishSave!: () => void;
  const pendingSave = new Promise<void>(resolve => { finishSave = resolve; });
  const { calls, user } = onboarding(pendingSave);
  await user.click(await button("Chess"));
  expect(calls).toEqual([]);
  await user.click(await button("Continue"));
  expect(await button("Skip this step")).toBeDisabled();
  expect(await button("Chess")).toBeDisabled();
  expect(calls).toEqual([]);
  finishSave();
  expect(await screen.findByRole("heading", { name: "Your profile" })).toHaveFocus();
  expect(calls).toEqual([["unique.setMyInterests2", { slugs: ["chess"] }]]);
  await user.click(await button("Skip this step"));
  expect(await button("Follow Lee")).toBeEnabled();
  expect(calls).toEqual([
    ["unique.setMyInterests2", { slugs: ["chess"] }],
    ["user.suggestions", { basis: "interests", limit: 6 }],
  ]);
});

it("skipping is read-only and returning to People discards a now-denied suggestion", async () => {
  const { calls, user, deny } = onboarding();
  await button("Chess");
  await user.click(await button("Skip this step"));
  await user.click(await button("Skip this step"));
  await button("Follow Lee");
  await user.click(await button("Back"));
  deny();
  await user.click(await button("Skip this step"));
  await screen.findByRole("alert");
  expect(screen.queryByText("Lee")).toBeNull();
  expect(calls).toEqual(Array(2).fill(["user.suggestions", { basis: "interests", limit: 6 }]));
});
