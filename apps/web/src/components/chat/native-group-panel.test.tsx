import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { NativeGroupPanel, NATIVE_GROUP_POLL_MS } from "./native-group-panel";
const mock = vi.hoisted(() => ({
  nativeGroup: vi.fn(),
  cutoverEnabled: vi.fn(() => false),
  stepUp: vi.fn(),
  eventHandler: undefined as ((event: { type: string }) => void) | undefined,
}));
vi.mock("@/lib/e2ee/native-group", () => ({ nativeGroup: mock.nativeGroup }));
vi.mock("@/lib/e2ee/native-dm-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/e2ee/native-dm-config")>()),
  nativeGroupCutoverEnabled: mock.cutoverEnabled,
}));
vi.mock("@/lib/step-up", () => ({ requestStepUp: mock.stepUp }));
vi.mock("./chat-api", () => ({
  useChatEvents: (handler: (event: { type: string }) => void) => {
    mock.eventHandler = handler;
  },
}));
vi.mock("./native-history-archive-entry", () => ({
  NativeHistoryArchiveEntry: () => null,
}));
const owner = "owner_fixture_a",
  conversation = "group_fixture";
const record = (o: string, d: string) => ({
  expectedOwnerId: o,
  deviceId: d.repeat(16),
});
const self = record(owner, "a"),
  secondSelf = record(owner, "b"),
  thirdSelf = record(owner, "c"),
  peer = record("owner_fixture_b", "d"),
  third = record("owner_fixture_c", "e");
const eligibleMembers = [
  { ownerId: owner, devices: [self, secondSelf, thirdSelf] },
  { ownerId: peer.expectedOwnerId, devices: [peer] },
  { ownerId: third.expectedOwnerId, devices: [third] },
];
const head = {
  generation: 1,
  groupId: "icmls_" + "a".repeat(32),
  rosterHash: "A".repeat(43),
};
function snapshot(state: "unrequested" | "pending" = "unrequested") {
  return {
    self,
    fingerprint: "S".repeat(43),
    status: {
      state,
      restartFrom: state === "pending" ? head : null,
      eligibleMembers,
      consentedDeviceIds: [],
      confirmedDeviceIds: [],
      roster: state === "pending" ? [self, peer, third] : [],
    },
    peers: [],
    restartCandidates: [],
    restartAllowed: true,
    restartAvailable: true,
    transitionPending: false,
    transitionBlocked: false,
    locallyBlocked: false,
    messages: [],
    locallyVerified: false,
    canSend: false,
    recoveredPending: false,
  };
}
const fp = "F".repeat(42) + "A";
beforeEach(() => {
  vi.clearAllMocks();
  mock.cutoverEnabled.mockReturnValue(false);
  mock.eventHandler = undefined;
});
afterEach(() => vi.useRealTimers());
it("requires one or two independently verified devices for every member, not automatic trust", async () => {
  const user = userEvent.setup();
  mock.nativeGroup.mockResolvedValue(snapshot());
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  const request = await screen.findByRole("button", {
    name: "Request an encrypted test conversation",
  });
  expect(request).toBeDisabled();
  expect(
    screen.getByRole("checkbox", { name: new RegExp(self.deviceId) }),
  ).toBeChecked();
  await user.click(
    screen.getByRole("checkbox", { name: new RegExp(secondSelf.deviceId) }),
  );
  expect(
    screen.getByRole("checkbox", { name: new RegExp(thirdSelf.deviceId) }),
  ).toBeDisabled();
  await user.click(screen.getByRole("checkbox", { name: peer.deviceId }));
  await user.type(
    screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${peer.deviceId}`),
    fp,
  );
  expect(request).toBeDisabled();
  await user.click(screen.getByRole("checkbox", { name: third.deviceId }));
  await user.type(
    screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${third.deviceId}`),
    fp,
  );
  expect(request).toBeDisabled();
  await user.type(
    screen.getByLabelText(
      `${nativeGroupCopy("en").verify}: ${secondSelf.deviceId}`,
    ),
    fp,
  );
  expect(request).toBeEnabled();
  await user.click(request);
  await waitFor(() =>
    expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
      kind: "request",
      selectedDeviceIds: [
        self.deviceId,
        secondSelf.deviceId,
        peer.deviceId,
        third.deviceId,
      ],
      fingerprints: {
        [secondSelf.deviceId]: fp,
        [peer.deviceId]: fp,
        [third.deviceId]: fp,
      },
      expectedHead: null,
    }),
  );
});
it("requires an exact independent fingerprint for every other selected leaf before consent", async () => {
  const user = userEvent.setup();
  mock.nativeGroup.mockResolvedValue(snapshot("pending"));
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  const agree = await screen.findByRole("button", {
    name: "Agree to this encrypted test conversation",
  });
  expect(agree).toBeDisabled();
  await user.type(
    screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${peer.deviceId}`),
    fp,
  );
  expect(agree).toBeDisabled();
  await user.type(
    screen.getByLabelText(`${nativeGroupCopy("en").verify}: ${third.deviceId}`),
    fp,
  );
  await user.click(agree);
  await waitFor(() =>
    expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
      kind: "consent",
      fingerprints: { [peer.deviceId]: fp, [third.deviceId]: fp },
      expectedHead: head,
    }),
  );
  expect(
    screen.queryByRole("button", { name: "Send" }),
  ).not.toBeInTheDocument();
});

function activeSnapshot(
  extra: Record<string, unknown> = {},
  statusExtra: Record<string, unknown> = {},
) {
  const base = snapshot("pending");
  return {
    ...base,
    locallyVerified: true,
    canSend: true,
    cutoverPending: false,
    cutoverExpired: false,
    cutoverNeedsStepUp: false,
    ...extra,
    status: {
      ...base.status,
      state: "active",
      plaintextWritesClosed: false,
      nativeCutover: null,
      cutoverAvailable: true,
      cutoverBlocked: null,
      activationApprovedDeviceIds: [],
      activationApprovals: [],
      ...statusExtra,
    },
  };
}
const closureAction = {
  kind: "approveCutover",
  expectedHead: head,
  acknowledged: true,
};
it("offers irreversible cutover only after an explicit checkbox and exact current-scope action", async () => {
  mock.cutoverEnabled.mockReturnValue(true);
  const user = userEvent.setup();
  const changed = vi.fn();
  mock.nativeGroup.mockResolvedValue(activeSnapshot());
  render(
    <NativeGroupPanel
      ownerId={owner}
      conversationId={conversation}
      onCutoverChanged={changed}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  const approve = await screen.findByRole("button", {
    name: "Approve closing ordinary messages",
  });
  expect(approve).toBeDisabled();
  expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
    kind: "refresh",
  });
  await user.click(
    screen.getByRole("checkbox", {
      name: "I understand that ordinary sending cannot be reopened.",
    }),
  );
  expect(approve).toBeEnabled();
  await user.click(approve);
  await waitFor(() =>
    expect(mock.nativeGroup).toHaveBeenLastCalledWith(
      owner,
      conversation,
      closureAction,
    ),
  );
  expect(changed).toHaveBeenCalled();
});
it("reports exact selected-device approval progress and removes closure controls when authoritative closure returns", async () => {
  mock.cutoverEnabled.mockReturnValue(true);
  const user = userEvent.setup(),
    closed = vi.fn();
  mock.nativeGroup
    .mockResolvedValueOnce(
      activeSnapshot({}, { activationApprovedDeviceIds: [peer.deviceId] }),
    )
    .mockResolvedValueOnce(
      activeSnapshot(
        {},
        {
          plaintextWritesClosed: true,
          cutoverAvailable: false,
          activationApprovedDeviceIds: [
            self.deviceId,
            peer.deviceId,
            third.deviceId,
          ],
        },
      ),
    );
  render(
    <NativeGroupPanel
      ownerId={owner}
      conversationId={conversation}
      onNativeClosed={closed}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  expect(await screen.findByText("1/3")).toBeInTheDocument();
  await user.click(
    screen.getByRole("checkbox", {
      name: "I understand that ordinary sending cannot be reopened.",
    }),
  );
  await user.click(
    screen.getByRole("button", { name: "Approve closing ordinary messages" }),
  );
  expect(
    await screen.findByText("Ordinary sending is permanently closed."),
  ).toBeInTheDocument();
  expect(closed).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole("button", { name: "Approve closing ordinary messages" }),
  ).not.toBeInTheDocument();
});
it("foreground hints and interval polls are bounded and never sign or retry a pending closure", async () => {
  vi.useFakeTimers();
  mock.cutoverEnabled.mockReturnValue(true);
  const hidden = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  mock.nativeGroup.mockResolvedValue(activeSnapshot({ cutoverPending: true }));
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Check device and refresh" }),
    );
  });
  expect(
    screen.getByText(
      "Approval is pending. Refresh to check the same request; no new approval is sent automatically.",
    ),
  ).toBeInTheDocument();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    mock.eventHandler?.({ type: "native-mls-hint" });
    mock.eventHandler?.({ type: "native-mls-hint" });
    mock.eventHandler?.({ type: "message" });
  });
  expect(mock.nativeGroup).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(NATIVE_GROUP_POLL_MS + 5);
  });
  expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
    kind: "poll",
  });
  expect(
    mock.nativeGroup.mock.calls.filter(
      (call) => call[2].kind === "approveCutover",
    ),
  ).toHaveLength(0);
  const count = mock.nativeGroup.mock.calls.length;
  hidden.mockReturnValue("hidden");
  await act(async () => {
    mock.eventHandler?.({ type: "native-mls-hint" });
    await vi.advanceTimersByTimeAsync(NATIVE_GROUP_POLL_MS * 2);
  });
  expect(mock.nativeGroup).toHaveBeenCalledTimes(count);
  hidden.mockRestore();
});
it("step-up is an identity check only; a user must explicitly refresh the pending approval afterwards", async () => {
  mock.cutoverEnabled.mockReturnValue(true);
  const user = userEvent.setup();
  mock.stepUp.mockResolvedValue(true);
  mock.nativeGroup.mockResolvedValue(
    activeSnapshot({ cutoverPending: true, cutoverNeedsStepUp: true }),
  );
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Confirm identity" }),
  );
  expect(mock.stepUp).toHaveBeenCalledTimes(1);
  expect(mock.nativeGroup).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
    kind: "refresh",
  });
});

it("required-from-birth mode stays locked pending verification and never offers historic cutover", async () => {
  mock.cutoverEnabled.mockReturnValue(true);
  const closed = vi.fn(), changed = vi.fn(), user = userEvent.setup();
  const base = snapshot();
  const required = {
    nativeRequired: true,
    plaintextWritesClosed: true,
    nativeCutover: null,
    cutoverAvailable: false,
    activationApprovals: [],
    activationApprovedDeviceIds: [],
  };
  mock.nativeGroup.mockResolvedValue({
    ...base,
    status: {...base.status,...required},
  });
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} closedNative requiredPending onNativeClosed={closed} onCutoverChanged={changed}/>);
  const request = await screen.findByRole("button",{name:"Create encrypted group"});
  expect(request).toBeDisabled();
  expect(screen.queryByRole("textbox",{name:"Write a message…"})).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Approve closing ordinary messages"})).not.toBeInTheDocument();
  expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,{kind:"poll",requireNativeRequired:true});
  mock.nativeGroup.mockResolvedValue(activeSnapshot({},required));
  await user.click(screen.getByRole("button",{name:"Check device and refresh"}));
  expect(await screen.findByText("Verified encrypted group is ready")).toBeInTheDocument();
  expect(screen.getByRole("textbox",{name:"Write a message…"})).toBeInTheDocument();
  expect(screen.queryByText("Ordinary sending is permanently closed.")).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Approve closing ordinary messages"})).not.toBeInTheDocument();
  expect(closed).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it("fails closed if a required thread receives a different, historic or legacy transport",async()=>{
  mock.nativeGroup.mockResolvedValue(activeSnapshot({},{
    nativeRequired:false,plaintextWritesClosed:true,cutoverAvailable:false,
  }));
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} closedNative requiredPending/>);
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.queryByRole("textbox",{name:"Write a message…"})).not.toBeInTheDocument();
  expect(screen.queryByRole("button",{name:"Approve closing ordinary messages"})).not.toBeInTheDocument();
});

it("loads an explicitly bounded earlier window without requesting another generation or signing consent",async()=>{
  const user=userEvent.setup();
  const recent = [{seq:51,deviceId:peer.deviceId,text:"recent fixture"}];
  mock.nativeGroup.mockResolvedValue(activeSnapshot({messages:recent,hasEarlierMessages:true}));
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
  await user.click(screen.getByRole("button",{name:"Check device and refresh"}));
  const earlier=await screen.findByRole("button",{name:"Load earlier messages"});
  mock.nativeGroup.mockResolvedValue(activeSnapshot({messages:[{seq:1,deviceId:peer.deviceId,text:"earlier fixture"},...recent],hasEarlierMessages:false}));
  await user.click(earlier);
  expect(await screen.findByText("earlier fixture")).toBeInTheDocument();
  expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,{kind:"history",expectedHead:head,historyLimit:100});
  expect(screen.queryByRole("button",{name:"Load earlier messages"})).not.toBeInTheDocument();
});
