import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { groupFileNotice } from "@/lib/i18n/group-file-notice";
import { MESSAGE_SHARE_RESUME } from "@/lib/message-share";
import { routeTree } from "@/routeTree.gen";
import { trpc } from "@/utils/trpc";

const auth = vi.hoisted(() => ({ signedIn: false }));
const session = () => auth.signedIn ? { user: { id: "reader", name: "Reader", username: "reader" } } : null;
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({ data: session(), isPending: false }),
    signIn: { email: async (_input: unknown, hooks: { onSuccess: (value: object) => void }) => {
      auth.signedIn = true;
      hooks.onSuccess({});
    } },
  },
  getSessionCached: async () => ({ data: session() }),
}));
vi.mock("@/lib/server-url", () => ({ getServerOrigin: () => "https://api.example.test" }));
vi.mock("@/components/social-app-shell", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/beta7/chrome", () => ({ Beta7Chrome: () => null }));

const invite = "ab".repeat(24);
const stickerPack = "cd".repeat(18);

function open(path: string) {
  const calls: { method: string; input: unknown }[] = [];
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const methods = url.pathname.split("/").at(-1)?.split(",") ?? [];
    const payload = JSON.parse(url.searchParams.get("input") ?? (typeof init?.body === "string" ? init.body : "{}"));
    return Response.json(methods.map((method, index) => {
      calls.push({ method, input: payload[index] });
      switch (method) {
        case "chat.joinByInvite": return { result: { data: { conversationId: "test-conversation" } } };
        case "etap1.sharedStickerPack": return { result: { data: { id: "test-pack", name: "Demo pack", stickers: [] } } };
        default: return { result: { data: null } };
      }
    }));
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), context: { queryClient, trpc } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return { router, calls, user: userEvent.setup() };
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Email"), "reader@example.test");
  await user.type(screen.getByLabelText("Password"), "synthetic-password");
  await user.click(screen.getByRole("button", { name: /^Sign In$/ }));
}

afterEach(() => {
  auth.signedIn = false;
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it.each(["?", "#"])("retains a %s chat link after sign-in but does not join before confirmation", async delimiter => {
  const { router, calls, user } = open("/messages" + delimiter + "invite=" + invite);
  expect(await screen.findByLabelText("Email")).toBeVisible();
  expect(router.state.location.search).toMatchObject({ returnTo: MESSAGE_SHARE_RESUME });
  expect(router.state.location.href).not.toContain(invite);
  expect(calls.some(call => call.method.startsWith("chat."))).toBe(false);

  await signIn(user);
  expect(await screen.findByLabelText("Invite code")).toHaveValue(invite);
  await waitFor(() => expect(router.state.location.href).toBe("/messages"));
  expect(calls.some(call => call.method === "chat.joinByInvite")).toBe(false);

  const join = screen.getByRole("button", { name: /^Join$/ });
  // The token is opaque. Explain the conditional risk without looking up private group metadata.
  expect(join).toHaveAccessibleDescription(groupFileNotice("en").beforeJoin);
  await user.click(join);
  await waitFor(() => expect(router.state.location.pathname).toBe("/messages/test-conversation"));
  // A pathname changes before the destination has fetched its first thread.
  // Finish the signed-in read in THIS fixture, rather than letting its queued
  // tRPC batch reach the next case's signed-out fetch recorder.
  await waitFor(() => expect(calls).toContainEqual({
    method: "chat.getConversation", input: { conversationId: "test-conversation" },
  }));
  expect(calls.filter(call => call.method === "chat.joinByInvite")).toEqual([{ method: "chat.joinByInvite", input: { token: invite } }]);
});

it("resumes sticker preview only after authentication, without automatic installation", async () => {
  const { router, calls, user } = open("/messages?stickerPack=" + stickerPack);
  expect(await screen.findByLabelText("Email")).toBeVisible();
  expect(router.state.location.href).not.toContain(stickerPack);
  expect(calls.some(call => call.method.includes("StickerPack"))).toBe(false);

  await signIn(user);
  expect(await screen.findByText("Demo pack")).toBeVisible();
  expect(calls.filter(call => call.method === "etap1.sharedStickerPack")).toEqual([{ method: "etap1.sharedStickerPack", input: { token: stickerPack } }]);
  expect(calls.some(call => call.method === "etap1.installStickerPack")).toBe(false);
  await waitFor(() => expect(router.state.location.href).toBe("/messages"));
});
