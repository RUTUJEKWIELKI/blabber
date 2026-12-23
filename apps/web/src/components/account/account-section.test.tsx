import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { AccountSecuritySection } from "./account-section";

const { status, getSessions, revokeOtherSessions } = vi.hoisted(() => ({ status: vi.fn(), getSessions: vi.fn(), revokeOtherSessions: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({ authClient: { revokeOtherSessions }, leaveViewerSession: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  Link: () => null,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/group-invite-preference", () => ({ GroupInvitePreference: () => null }));
vi.mock("@/utils/trpc", () => ({
  trpcClient: {},
  trpc: { account: new Proxy({}, { get: (_, key: string) => ({
    queryOptions: () => ({ queryKey: ["account", key], queryFn: key === "status" ? status : key === "sessions" ? getSessions : () => ({}) }),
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
  getSessions.mockReset().mockResolvedValue([]);
  revokeOtherSessions.mockReset().mockResolvedValue({});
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

it("never displays a negative email verdict while security status is loading", () => {
  status.mockReturnValue(new Promise(() => {}));
  panel();
  const email = within(document.getElementById("settings-security-email")!.parentElement!);
  expect(email.getByRole("status")).toHaveTextContent("Loading");
  expect(email.queryByText("Not verified")).not.toBeInTheDocument();
});

it("provides deep links to the real sections and labels each native privacy picker", async () => {
  status.mockResolvedValue({ ...account, twoFactorEnabled: false });
  panel();
  expect(await screen.findByRole("combobox", { name: "Email on profile" })).toHaveValue("onlyMe");
  for (const id of ["settings-account-security", "settings-security-email", "settings-security-two-factor", "settings-account-sessions",
    "settings-security-switcher", "settings-security-privacy", "settings-security-step-up", "settings-account-export", "settings-security-danger"]) {
    expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
    expect(document.getElementById(id)).toHaveAttribute("tabindex", "-1");
  }
});

it("keeps the current device first; bulk sign-out requires confirmation and leaves Cancel focused by default", async () => {
  status.mockResolvedValue({ ...account, twoFactorEnabled: true });
  const session = { createdAt: "2026-01-03T08:00:00Z", expiresAt: "2026-01-08T08:00:00Z" };
  const here = { ...session, current: true, id: "here", userAgent: "Current browser" };
  getSessions.mockResolvedValueOnce([{ ...session, current: false, id: "other", userAgent: "Other browser" }, here]).mockResolvedValue([here]);
  panel();
  const input = userEvent.setup();
  const devices = within(document.getElementById("settings-account-sessions")!.parentElement!);
  const trigger = await devices.findByRole("button", { name: "Sign out other sessions" });
  expect(devices.getAllByRole("listitem")[0]).toHaveTextContent("This device");
  await input.click(trigger);
  expect(devices.getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(revokeOtherSessions).not.toHaveBeenCalled();
  await input.keyboard("{Escape}");
  const restored = devices.getByRole("button", { name: "Sign out other sessions" });
  expect(restored).toHaveFocus();
  await input.click(restored);
  await input.click(within(devices.getByRole("group", { name: "Sign out every device except this one?" })).getByRole("button", { name: "Sign out other sessions" }));
  expect(revokeOtherSessions).toHaveBeenCalledTimes(1);
});

it("shows a failed device request as an error instead of an empty session list", async () => {
  status.mockResolvedValue({ ...account, twoFactorEnabled: false });
  getSessions.mockRejectedValueOnce(new Error("network unavailable")).mockResolvedValueOnce([]);
  panel();
  const devices = within(document.getElementById("settings-account-sessions")!.parentElement!);
  expect(await devices.findByRole("alert")).toHaveTextContent("Could not load sessions");
  expect(devices.queryByText("No sessions returned.")).not.toBeInTheDocument();
  await userEvent.setup().click(devices.getByRole("button", { name: "Try again" }));
  expect(await devices.findByText("No sessions returned.")).toBeVisible();
});
