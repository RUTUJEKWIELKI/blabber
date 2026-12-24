import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getFeedTab, syncAccountScope } from "@/lib/preferences";
import { getOnboardingState, setOnboardingState } from "@/lib/design-v3";
import { DEFAULT_QUIET_PREFS, setQuietPrefs } from "@/components/unique/quiet";
import { trpc } from "@/utils/trpc";
import { routeTree } from "../routeTree.gen";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
}));
vi.mock("./beta7/chrome", () => ({ Beta7Chrome: () => null }));

function onboarding(pendingSave?: Promise<void>, remotePolicy: typeof DEFAULT_QUIET_PREFS | null = DEFAULT_QUIET_PREFS) {
  const calls: unknown[] = [];
  let saved: string[] = [];
  const methodsSeen: string[] = [];
  let denied = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url, window.location.origin);
    if (!searchParams.has("batch")) return Response.json({ result: { data: {} } });
    const methods = pathname.split("/").at(-1)!.split(",");
    methodsSeen.push(...methods);
    if (pendingSave && methods.includes("unique.setMyInterests2")) await pendingSave;
    const inputs = JSON.parse(String(init?.body ?? searchParams.get("input") ?? "{}"));
    return Response.json(methods.map((method, index) => {
      const input = inputs[index];
      if (method === "unique.prefs") return remotePolicy
        ? { result: { data: remotePolicy } }
        : { error: { message: "Unavailable", code: -32003, data: { code: "FORBIDDEN" } } };
      if (method === "unique.interestCatalog2") {
        return { result: { data: { all: ["gaming", "chess"], max: 16 } } };
      }
      if (method === "unique.myInterests2") return { result: { data: { slugs: saved, custom: [] } } };
      if (method === "unique.setMyInterests2") {
        calls.push([method, input]);
        saved = input.slugs;
        return { result: { data: { slugs: saved } } };
      }
      if (method === "extras.listSpaces") {
        expect(input).toEqual({ discoverableOnly: true });
        if (denied) return { error: { message: "Unavailable", code: -32003, data: { code: "FORBIDDEN" } } };
        return { result: { data: { items: [
          { id: "gardens", name: "Gardens", description: null, mine: false, joined: false, owner: { id: "a" }, hasPublicChannel: true },
          { id: "knights", name: "Chess nights", description: null, mine: false, joined: false, owner: { id: "b" }, hasPublicChannel: true },
          { id: "hidden", name: "Private Chess", description: null, mine: false, joined: false, owner: { id: "c" }, hasPublicChannel: false },
        ] } } };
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
  return { calls, methodsSeen, router, user: userEvent.setup(), deny: () => { denied = true; } };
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
  await screen.findAllByRole("alert");
  expect(screen.queryByText("Lee")).toBeNull();
  expect(calls).toEqual(Array(2).fill(["user.suggestions", { basis: "interests", limit: 6 }]));
});


it("ranks real public Space previews by saved interests and never joins or follows automatically", async () => {
  const { user, methodsSeen, deny } = onboarding();
  await user.click(await button("Chess"));
  expect(methodsSeen).not.toContain("extras.listSpaces");
  await user.click(await button("Continue"));
  await user.click(await button("Skip this step"));
  const chess = await screen.findByRole("link", { name: "Chess nights" });
  expect(chess).toHaveAttribute("href", "/spaces?space=knights");
  expect(screen.getAllByRole("link").indexOf(chess)).toBeLessThan(screen.getAllByRole("link").indexOf(screen.getByRole("link", { name: "Gardens" })));
  expect(screen.queryByText("Private Chess")).toBeNull();
  expect(methodsSeen.filter(name => /join|follow|invite/i.test(name))).toEqual([]);
  await user.click(await button("Back"));
  deny();
  await user.click(await button("Skip this step"));
  await screen.findAllByRole("alert");
  expect(screen.queryByText("Chess nights")).toBeNull();
  expect(await screen.findByRole("link", { name: "Browse spaces" })).toHaveAttribute("href", "/spaces");
});

it("suppresses discovery requests when local Quiet mode disables recommendations", async () => {
  setOnboardingState("reader", { status: "pending", step: 2 });
  setQuietPrefs({ ...DEFAULT_QUIET_PREFS, quietEnabled: true, quietNoRecommendations: true }, "reader");
  const { methodsSeen, user } = onboarding();
  expect(await screen.findByText("No recommendations or trends")).toBeVisible();
  expect(methodsSeen).not.toContain("user.suggestions");
  expect(methodsSeen).not.toContain("extras.listSpaces");
  await user.click(await button("Continue"));
  expect(await screen.findByRole("radio", { name: "For you" })).toBeDisabled();
  expect(screen.getByRole("radio", { name: "Following" })).toBeChecked();
  expect(getFeedTab()).toBe("for-you");
});

it("lands on Home with the selected feed without changing follow or Space memberships", async () => {
  setOnboardingState("reader", { status: "pending", step: 3 });
  const { methodsSeen, user, router } = onboarding();
  const following = await screen.findByRole("radio", { name: "Following" });
  await waitFor(() => expect(following).toBeEnabled());
  await user.click(following);
  expect(getFeedTab()).toBe("for-you");
  await user.click(await button("Start reading"));
  await waitFor(() => expect(router.state.location.pathname).toBe("/home"));
  expect(getOnboardingState("reader").status).toBe("done");
  expect(getFeedTab()).toBe("following");
  expect(methodsSeen.filter(name => /toggleFollow|joinSpace|accept.*Invite/i.test(name))).toEqual([]);
});

it.each([
  { name: "Quiet is active on another device", policy: { ...DEFAULT_QUIET_PREFS, quietEnabled: true } },
  { name: "the policy check is unavailable", policy: null },
])("does not fetch recommendations when $name", async ({ policy }) => {
  setOnboardingState("reader", { status: "pending", step: 2 });
  const { methodsSeen } = onboarding(undefined, policy);
  if (policy) await screen.findByText("No recommendations or trends");
  else await screen.findByRole("alert");
  expect(methodsSeen).toContain("unique.prefs");
  expect(methodsSeen).not.toContain("user.suggestions");
  expect(methodsSeen).not.toContain("extras.listSpaces");
});