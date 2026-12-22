import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usernameCopy } from "@/lib/i18n/required-username";
import { setCachedViewer } from "@/lib/viewer-cache";
import { RequiredUsername } from "./required-username";

const { lookup, claim, signOut, refresh, resetSession, leave, navigate, invalidate } = vi.hoisted(() => ({
  lookup: vi.fn(), claim: vi.fn(), signOut: vi.fn(), refresh: vi.fn(), resetSession: vi.fn(),
  leave: vi.fn(), navigate: vi.fn(), invalidate: vi.fn(),
}));

vi.mock("@tanstack/react-router", async original => ({
  ...await original<typeof import("@tanstack/react-router")>(),
  useRouter: () => ({ navigate, invalidate }),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: { signOut }, getSessionCached: refresh, invalidateSessionCache: resetSession, leaveViewerSession: leave,
}));
vi.mock("@/utils/trpc", () => ({
  trpc: { user: {
    myUsername: { queryKey: () => ["myUsername"], queryOptions: () => ({ queryKey: ["myUsername"], queryFn: lookup }) },
    claimMyUsername: { mutationOptions: () => ({ mutationFn: claim }) },
    profile: { queryFilter: () => ({ queryKey: ["profile"] }) },
  } },
}));
vi.mock("./account/appeal-form", () => ({ AppealForm: () => <div>Appeal recovery controls</div> }));
vi.mock("./account/account-section", () => ({ AccountSecuritySection: () => <div>Account recovery controls</div> }));

const copy = usernameCopy("en");
const owner = { id: "reader", username: null };
const success = { id: "reader", username: "my_handle" };

function show(sessionUsername: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setCachedViewer(client, owner.id);
  render(<QueryClientProvider client={client}><RequiredUsername user={{ ...owner, username: sessionUsername }}>
    <main>Private timeline</main>
  </RequiredUsername></QueryClientProvider>);
  return client;
}

beforeEach(() => {
  localStorage.setItem("incommon:language", "en");
  vi.resetAllMocks();
  lookup.mockResolvedValue(owner);
  refresh.mockResolvedValue({ data: { user: success } });
  // jsdom does not model a browser's top layer; emulate the native open flag.
  if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  if (!HTMLDialogElement.prototype.close) HTMLDialogElement.prototype.close = function () { this.open = false; };
});

describe("required username boundary", () => {
  it("does not add an extra request for a signed-in user with a valid handle", async () => {
    show("confirmed_reader");
    expect(screen.getByText("Private timeline")).toBeVisible();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("uses the current owner's server value even when their session omits the handle", async () => {
    lookup.mockResolvedValue(success);
    show();
    expect(await screen.findByText("Private timeline")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the outlet unmounted while loading and when a legacy session has a malformed handle", async () => {
    let finish!: (value: typeof owner) => void;
    lookup.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    show("invalid/username");
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.queryByText("Private timeline")).toBeNull();
    finish(owner);
    const dialog = await screen.findByRole("dialog", { name: copy.title });
    expect(screen.getByRole("textbox")).toHaveFocus();
    expect(fireEvent(dialog, new Event("cancel", { cancelable: true }))).toBe(false);
    fireEvent.click(dialog);
    expect(dialog).toHaveAttribute("open");
    expect(screen.queryByText("Private timeline")).toBeNull();
  });

  it("treats a non-canonical legacy handle as unclaimed and prefills its canonical form", async () => {
    lookup.mockResolvedValue({ id: "reader", username: " Alex_1 " });
    claim.mockResolvedValue({ id: "reader", username: "alex_1" });
    show(" Alex_1 ");
    const field = await screen.findByRole("textbox");
    expect(screen.queryByText("Private timeline")).toBeNull();
    await waitFor(() => expect(field).toHaveValue("alex_1"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(claim.mock.calls.at(-1)?.[0]).toEqual({ expectedUserId: owner.id, username: "alex_1" });
    expect(await screen.findByText("Private timeline")).toBeVisible();
  });

  it("rejects malformed entries locally, keeps conflicts editable, and unlocks only after acknowledgement", async () => {
    const user = userEvent.setup();
    const client = show();
    const field = await screen.findByRole("textbox");
    await user.type(field, "a/");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(claim).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.hint);
    await user.clear(field);
    await user.type(field, "already_taken");
    claim.mockRejectedValueOnce({ data: { code: "CONFLICT" } });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.taken);
    expect(screen.queryByText("Private timeline")).toBeNull();

    await user.clear(field);
    await user.type(field, "@My_Handle");
    let finish!: (value: typeof success) => void;
    claim.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await user.keyboard("{Enter}");
    expect(claim.mock.calls.at(-1)?.[0]).toEqual({ expectedUserId: owner.id, username: "my_handle" });
    expect(screen.queryByText("Private timeline")).toBeNull();
    finish(success);
    expect(await screen.findByText("Private timeline")).toBeVisible();
    expect(client.getQueryData(["myUsername"])).toEqual(success);
    expect(refresh).toHaveBeenCalledWith({ force: true });
  });

  it("does not grant access using a different account's handle and offers retry on error", async () => {
    lookup.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ id: "other", username: "their_handle" });
    show();
    const retry = await screen.findByRole("button", { name: "Try again" });
    await userEvent.click(retry);
    await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("Private timeline")).toBeNull();
  });

  it("recovers a committed handle if the save response was lost", async () => {
    const user = userEvent.setup();
    show();
    const field = await screen.findByRole("textbox");
    await user.type(field, "my_handle");
    lookup.mockResolvedValueOnce(success);
    claim.mockRejectedValueOnce(new Error("network interrupted"));
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Private timeline")).toBeVisible();
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it("does not bind a late successful claim to the next signed-in account", async () => {
    const user = userEvent.setup();
    const client = show();
    const field = await screen.findByRole("textbox");
    await user.type(field, "my_handle");
    let finish!: (value: typeof success) => void;
    claim.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await user.keyboard("{Enter}");
    setCachedViewer(client, "other-account");
    finish(success);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Saving..." })).toBeNull());
    expect(client.getQueryData(["myUsername"])).not.toEqual(success);
    expect(screen.queryByText("Private timeline")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("preserves suspension appeals without running or mounting the normal application", async () => {
    lookup.mockRejectedValue({ data: { code: "FORBIDDEN" }, message: "Restricted" });
    show();
    expect(await screen.findByText("Appeal recovery controls")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText("Private timeline")).toBeNull();
    expect(claim).not.toHaveBeenCalled();
  });

  it("offers account recovery and sign-out without dismissing or assigning a handle", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: copy.manage }));
    expect(await screen.findByText("Account recovery controls")).toBeVisible();
    signOut.mockResolvedValueOnce({ error: {} }).mockResolvedValueOnce({});
    const exit = screen.getByRole("button", { name: "Sign out" });
    await userEvent.click(exit);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not sign out");
    expect(leave).not.toHaveBeenCalled();
    await userEvent.click(exit);
    expect(leave).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith({ to: "/" });
    expect(claim).not.toHaveBeenCalled();
  });
});
