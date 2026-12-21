import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trpc } from "@/utils/trpc";
import { routeTree } from "../../routeTree.gen";
import { BotTokensSection } from "./bot-tokens-section";

const auth = vi.hoisted(() => ({ id: "reader" }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: auth.id } } }) },
  getSessionCached: async () => ({ data: { user: { id: "reader", name: "Reader", username: "reader" } } }),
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
  it.each([43, 64])("creates and copies a %i-character token payload without caching the secret", async (size) => {
    const token = "ibot_" + "x".repeat(size);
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
    const reveal = await panel.findByRole("button", { name: "Reveal token" });
    expect(panel.queryByText(token)).not.toBeInTheDocument();
    expect(api).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/api\/bots\/v1\/tokens$/), expect.objectContaining({
      method: "POST", credentials: "include", cache: "no-store", redirect: "error",
      body: JSON.stringify({ name: "Calendar", scopes: ["posts:read"] }),
    }));
    expect(JSON.stringify([localStorage, sessionStorage, queryClient.getQueriesData({})])).not.toContain(token);
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    await user.click(panel.getByRole("button", { name: "Copy" }));
    expect(copy).toHaveBeenCalledWith(token);
    await user.click(reveal);
    expect(panel.getByText(token)).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Appearance" }));
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Account" }));
    await screen.findByText("Calendar");
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("requires a fresh publishing acknowledgement and resets to read-only after closing", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ tokens: [] }))
      .mockResolvedValueOnce(Response.json({ token, credential: { ...credential, scopes: ["posts:write"] } }, { status: 201 }));
    render(<BotTokensSection ownerId="reader" />);
    await user.type(await screen.findByLabelText("Token name"), "Calendar");
    const submit = screen.getByRole("button", { name: "Create token" });
    const read = screen.getByLabelText("Read my public posts");
    const write = screen.getByLabelText("Publish publicly as me");
    await user.click(write);
    expect(submit).toBeDisabled();
    await user.click(screen.getByLabelText(/I understand this bot/));
    expect(submit).toBeEnabled();
    await user.click(write);
    await user.click(read);
    await user.click(write);
    expect(submit).toBeDisabled();
    await user.click(screen.getByLabelText(/I understand this bot/));
    await user.click(submit);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    await user.click(await screen.findByRole("button", { name: "Copy" }));
    expect(await screen.findByText(/Could not copy/)).toBeInTheDocument();
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reveal token" }));
    expect(screen.getByText(token)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Hide token" }));
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    expect(screen.queryByText("Test your connection")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("button", { name: "Reveal token" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Read my public posts")).toBeChecked();
    expect(screen.getByLabelText("Publish publicly as me")).not.toBeChecked();
    expect(api.mock.calls[1]?.[1].body).toBe(JSON.stringify({ name: "Calendar", scopes: ["posts:write"] }));
  });

  it("copies a non-publishing connection check, never the secret or token name", async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    api.mockResolvedValueOnce(Response.json({ tokens: [] }))
      .mockResolvedValueOnce(Response.json({ token, credential }, { status: 201 }));
    render(<BotTokensSection ownerId="reader" />);
    await user.type(await screen.findByLabelText("Token name"), credential.name);
    await user.click(screen.getByRole("button", { name: "Create token" }));
    await user.click(await screen.findByRole("button", { name: "Close" }));
    await user.click(screen.getByText("Test your connection"));
    await user.click(screen.getByRole("button", { name: "Copy example" }));
    const example = copy.mock.calls[0]?.[0];
    expect(example).toContain("process.env.INCOMMON_TOKEN");
    expect(example).toContain("/api/bots/v1/me");
    expect(example).toContain('redirect: "error"');
    expect(example).not.toContain("POST");
    expect(example).not.toContain(token);
    expect(example).not.toContain(credential.name);
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("does not restore the secret after leaving the page during creation", async () => {
    const user = userEvent.setup();
    let finish!: (response: Response) => void;
    api.mockResolvedValueOnce(Response.json({ tokens: [] }))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    render(<BotTokensSection ownerId="reader" />);
    await user.type(await screen.findByLabelText("Token name"), "Calendar");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    fireEvent(window, new Event("pagehide"));
    finish(Response.json({ token, credential }, { status: 201 }));
    await screen.findByRole("button", { name: "Revoke Calendar" });
    expect(screen.queryByRole("button", { name: "Reveal token" })).not.toBeInTheDocument();
    expect(screen.queryByText(token)).not.toBeInTheDocument();
  });

  it("offers revocation instead of issuance at the active-token limit", async () => {
    const tokens = Array.from({ length: 10 }, (_, index) => ({ ...credential, id: String(index), name: "Calendar " + index }));
    api.mockResolvedValueOnce(Response.json({ tokens }));
    render(<BotTokensSection ownerId="reader" />);
    await screen.findByText(/You have 10 active tokens/);
    expect(screen.getByRole("button", { name: "Revoke Calendar 0" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Create token" })).not.toBeInTheDocument();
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
    expect(await screen.findByRole("alert")).toHaveTextContent("Token creation could not be confirmed");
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
    await user.click(await screen.findByRole("button", { name: "Reveal token" }));
    await screen.findByText(token);
    auth.id = "different";
    rerender(<BotTokensSection ownerId="reader" />);
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Authentication required");
  });
});

describe("token list failure recovery", () => {
  it.each([
    [503, "bot_setup_required", "Bot tokens are not set up"],
    [503, "maintenance", "maintenance"],
    [500, "bot_request_failed", "could not load your token list"],
    [403, "invalid_origin", "not allowed to manage tokens"],
    [401, "session_required", "Authentication required"],
    [429, "rate_limited", "Too many requests"],
    [200, "bad_response", "invalid token list"],
  ] as const)("shows safe instructions for GET %i %s and retries only a read", async (status, error, expected) => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ error, message: token }, { status }))
      .mockResolvedValueOnce(Response.json({ tokens: [credential] }));
    render(<BotTokensSection ownerId="reader" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(expected);
    expect(screen.queryByText(token)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create token" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reload tokens" }));
    expect(await screen.findByText("Calendar")).toBeVisible();
    expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "GET"]);
  });

  it("distinguishes a network failure loading tokens from a mutation", async () => {
    api.mockRejectedValueOnce(new Error("offline"));
    render(<BotTokensSection ownerId="reader" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the token service");
  });

  it("never resends a DELETE whose reply was lost", async () => {
    const user = userEvent.setup();
    api.mockResolvedValueOnce(Response.json({ tokens: [credential] }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ tokens: [] }));
    render(<BotTokensSection ownerId="reader" />);
    await user.click(await screen.findByRole("button", { name: "Revoke Calendar" }));
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Revocation could not be confirmed");
    await user.click(screen.getByRole("button", { name: "Reload tokens" }));
    await screen.findByText("No active bot tokens.");
    expect(api.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "DELETE", "GET"]);
  });
});
