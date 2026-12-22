import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { AccountSecuritySection } from "./account-section";

const status = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth-client", () => ({ authClient: {}, leaveViewerSession: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  Link: () => null,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/group-invite-preference", () => ({ GroupInvitePreference: () => null }));
vi.mock("@/utils/trpc", () => ({
  trpcClient: {},
  trpc: { account: new Proxy({}, { get: (_, key: string) => ({
    queryOptions: () => ({ queryKey: ["account", key], queryFn: key === "status" ? status : () => key === "sessions" ? [] : {} }),
    mutationOptions: (options: unknown) => options,
  }) }) },
}));

function panel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AccountSecuritySection user={{ id: "local-user" }} /></QueryClientProvider>);
  return within(screen.getByRole("heading", { name: "Two-factor authentication" }).parentElement!);
}
const account = { emailVerified: true, loginEvents: [], deletion: { status: "none" }, fieldVisibility: {}, privacy: {} };
beforeEach(() => {
  status.mockReset();
  localStorage.setItem("incommon:language", "en");
});

it("does not present a pending two-factor enrollment as off or offer changes", () => {
  status.mockReturnValue(new Promise(() => {}));
  const controls = panel();
  expect(controls.queryByText("Off")).not.toBeInTheDocument();
  expect(controls.queryByRole("button", { name: "Enable two-factor" })).not.toBeInTheDocument();
  expect(controls.getByLabelText("Account password")).toBeDisabled();
});

it("offers retry after an enrollment failure, then reflects the server's enrolled state", async () => {
  status.mockRejectedValueOnce(new Error("network unavailable"))
    .mockResolvedValueOnce({ ...account, twoFactorEnabled: true });
  const controls = panel();
  const retry = await controls.findByRole("button", { name: "Try again" });
  expect(controls.getByText("Could not load safety settings.")).toBeVisible();
  expect(controls.queryByRole("button", { name: "Enable two-factor" })).not.toBeInTheDocument();
  await userEvent.setup().click(retry);
  expect(await controls.findByRole("button", { name: "Disable two-factor" })).toBeVisible();
  expect(controls.getByText("On")).toBeVisible();
  expect(controls.queryByRole("button", { name: "Enable two-factor" })).not.toBeInTheDocument();
});

it("offers enrollment only for a confirmed unenrolled account", async () => {
  status.mockResolvedValue({ ...account, twoFactorEnabled: false });
  const controls = panel();
  expect(await controls.findByRole("button", { name: "Enable two-factor" })).toBeVisible();
  expect(controls.getByText("Off")).toBeVisible();
  expect(controls.queryByRole("button", { name: "Disable two-factor" })).not.toBeInTheDocument();
});
