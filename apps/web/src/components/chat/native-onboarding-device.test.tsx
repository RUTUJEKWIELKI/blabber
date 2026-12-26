import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { setCachedViewer } from "@/lib/viewer-cache";
import { NativeOnboardingDevice } from "./native-onboarding-device";

const env = vi.hoisted(() => ({dm: true, production: false, required: true, backup: false, policy: vi.fn()}));
vi.mock("@/lib/e2ee/native-dm-config", () => ({nativeDmEnabled: () => env.dm, get nativeProductionBuild(){return env.production;},
  nativeGroupRequiredEnabled: () => env.required, nativeHistoryArchiveEnabled: () => env.backup}));
vi.mock("@/utils/trpc", () => ({trpcClient: {chat: {nativeEncryptionPolicyStatus: {query: env.policy}}}}));
function mount(owner = "new-member", viewer = owner) {
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}}});
  setCachedViewer(cache, viewer);
  const onSetup = vi.fn();
  const view = render(<QueryClientProvider client={cache}><I18nProvider>
    <NativeOnboardingDevice ownerId={owner} busy={false} onSetup={onSetup}/>
  </I18nProvider></QueryClientProvider>);
  return {cache, onSetup, ...view};
}
beforeEach(() => {vi.clearAllMocks(); env.dm=true; env.production=false; env.required=true; env.backup=false; localStorage.setItem("incommon:language","en");});
describe("new-member encryption setup", () => {
  it("does not advertise or fetch when this viewer or this build cannot use native devices", () => {
    const stale = mount("previous", "current"); expect(screen.queryByRole("region")).toBeNull(); stale.unmount();
    env.dm=false; mount(); expect(screen.queryByRole("region")).toBeNull(); expect(env.policy).not.toHaveBeenCalled();
  });
  it("does not advertise or fetch the limited production test pilot during ordinary onboarding", () => {
    env.production=true; mount();
    expect(screen.queryByRole("region")).toBeNull();
    expect(env.policy).not.toHaveBeenCalled();
  });
  it("does not promise any encryption state when the required-mode policy is unavailable", async () => {
    env.policy.mockRejectedValue(new Error("unavailable")); mount();
    await waitFor(() => expect(env.policy).toHaveBeenCalledOnce()); expect(screen.queryByRole("region")).toBeNull();
  });
  it("shows optional test-device mode only when mandatory admission is disabled", async () => {
    env.policy.mockResolvedValue({birthRequired:false,existing:"disabled"}); const {onSetup} = mount();
    expect(await screen.findByText(/Ordinary messages are unchanged/)).toBeVisible(); expect(onSetup).not.toHaveBeenCalled();
  });
  it("describes existing but not birth coverage when those policy states differ", async () => {
    env.policy.mockResolvedValue({birthRequired:false,existing:"frozen"}); mount();
    expect(await screen.findByText(/Earlier ordinary messages/)).toBeVisible(); expect(screen.queryByText(/Ordinary messages are unchanged/)).toBeNull();
  });
  it("offers actual setup, distinguishes optional read-only backup and drops the stale owner immediately", async () => {
    env.backup=true; env.policy.mockResolvedValue({birthRequired:true,existing:"complete"}); const {cache,onSetup} = mount();
    expect(await screen.findByText(/Download and keep its recovery key/)).toBeVisible(); expect(screen.getByText(/not active device keys/)).toBeVisible();
    expect(onSetup).not.toHaveBeenCalled(); await userEvent.click(screen.getByRole("button", {name:"Set up encryption"})); expect(onSetup).toHaveBeenCalledOnce();
    act(() => setCachedViewer(cache, "another")); expect(screen.queryByRole("region")).toBeNull();
  });
});
