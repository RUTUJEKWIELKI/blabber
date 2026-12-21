import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { CommunityInvites } from "./community-invites";

const mocks = vi.hoisted(() => ({ mine: vi.fn(), issue: vi.fn(), revoke: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "owner" } } }) },
}));
vi.mock("@/utils/trpc", () => ({
  trpc: { beta: { community: { mine: {
    queryOptions: () => ({ queryKey: ["community"], queryFn: mocks.mine }),
  } } } },
  trpcClient: { beta: { community: { issue: { mutate: mocks.issue }, revoke: { mutate: mocks.revoke } } } },
}));

const state = {
  points: 3, threshold: 3, unlocked: true, closed: false, verifiedEmail: true,
  remaining: 5, limit: 5, active: [],
};
const token = "z".repeat(43);
const row = { id: "abcdef-123", aurora: true, expiresAt: "2030-01-01T10:00:00Z" };

function openPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const panel = (id: string) => <QueryClientProvider client={client}><CommunityInvites ownerId={id} /></QueryClientProvider>;
  const view = render(panel("owner"));
  return { client, user: userEvent.setup(), switchAccount: () => view.rerender(panel("other")) };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem("incommon:language", "en");
  mocks.mine.mockResolvedValue(state);
  mocks.issue.mockResolvedValue({ ...row, token });
  mocks.revoke.mockResolvedValue({ ok: true });
});

it("uses the server threshold and never enables the reward with fewer points", async () => {
  mocks.mine.mockResolvedValue({ ...state, threshold: 12, unlocked: false });
  openPanel();
  expect(await screen.findByText(/3 \/ 12 points/)).toBeVisible();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create invitation" })).toBeEnabled();
});

it("shows the private link once, never caches the secret and revokes by ID", async () => {
  mocks.mine.mockResolvedValueOnce(state).mockResolvedValueOnce({ ...state, active: [row] });
  const { user, client } = openPanel();
  await user.click(await screen.findByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Create invitation" }));
  expect(mocks.issue).toHaveBeenCalledWith({ ownerId: "owner", aurora: true });
  const link = window.location.origin + "/register?invite_card=community#join=" + token;
  expect(await screen.findByText(link)).toBeVisible();
  expect(JSON.stringify(client.getQueriesData({}))).not.toContain(token);
  await user.click(await screen.findByRole("button", { name: "Revoke #abcdef" }));
  await waitFor(() => expect(screen.queryByText(link)).not.toBeInTheDocument());
  expect(mocks.revoke).toHaveBeenCalledWith({ id: row.id, ownerId: "owner" });
});

it("clears the private link on an account switch", async () => {
  mocks.mine.mockResolvedValueOnce(state).mockResolvedValue({ ...state, active: [row] });
  const { user, switchAccount } = openPanel();
  await user.click(await screen.findByRole("button", { name: "Create invitation" }));
  expect(await screen.findByText(/register\?invite_card=community#join=/)).toBeVisible();
  switchAccount();
  expect(screen.queryByText(/register\?invite_card=community#join=/)).not.toBeInTheDocument();
});
