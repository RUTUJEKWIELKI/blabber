import {
  act,
  fireEvent,
  render as reactRender,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { setCachedViewer } from "@/lib/viewer-cache";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { conversationGuide } from "@/lib/i18n/native-conversation-guide";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { NativeGroupPanel, NATIVE_GROUP_POLL_MS } from "./native-group-panel";
const mock = vi.hoisted(() => ({
  nativeGroup: vi.fn(),
  cutoverEnabled: vi.fn(() => false),
  productionDm: vi.fn(() => false),
  accountAdmission: vi.fn(),
  recoveryStatus: vi.fn(), localDevice: vi.fn(),
  mediaEnabled: vi.fn(() => false),
  stepUp: vi.fn(),
  lease: vi.fn(),
  eventHandler: undefined as ((event: { type: string }) => void) | undefined,
}));
vi.mock("@/lib/e2ee/native-device-management", () => ({readNativeRecoveryStatus: mock.recoveryStatus, inspectNativeLocalDevice: mock.localDevice}));
vi.mock("@/lib/e2ee/native-group", () => ({ nativeGroup: mock.nativeGroup }));
vi.mock("@/lib/e2ee/native-production-admission", () => ({readProductionAdmission: mock.accountAdmission}));
vi.mock("@/lib/e2ee/native-attachments", async (original) => ({
  ...(await original<typeof import("@/lib/e2ee/native-attachments")>()), nativeAttachmentObjectUrl: mock.lease,
}));
vi.mock("@/lib/e2ee/native-dm-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/e2ee/native-dm-config")>()),
  nativeGroupCutoverEnabled: mock.cutoverEnabled,
  nativeProductionDmEnabled: mock.productionDm,
  nativeGroupMediaEnabled: mock.mediaEnabled,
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
let cache: QueryClient;
function render(component: ReactElement) { return reactRender(component,{wrapper: ({children}) => <QueryClientProvider client={cache}>{children}</QueryClientProvider>}); }
beforeEach(() => {
  vi.clearAllMocks();
  cache = new QueryClient();setCachedViewer(cache,owner);
  mock.cutoverEnabled.mockReturnValue(false);
  mock.productionDm.mockReturnValue(false);
  mock.recoveryStatus.mockReset().mockResolvedValue({required:false,configured:false,publicKey:null});
  mock.localDevice.mockReset().mockResolvedValue({deviceId:self.deviceId,state:"ready"});
  mock.accountAdmission.mockResolvedValue({ eligible: true, acceptingNew: true, mode: "ready", accountWideDm: false });
  mock.mediaEnabled.mockReturnValue(false);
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
  const closed = vi.fn(),
    changed = vi.fn(),
    user = userEvent.setup();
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
    status: { ...base.status, ...required },
  });
  render(
    <NativeGroupPanel
      ownerId={owner}
      conversationId={conversation}
      closedNative
      requiredPending
      onNativeClosed={closed}
      onCutoverChanged={changed}
    />,
  );
  const request = await screen.findByRole("button", {
    name: "Create encrypted group",
  });
  expect(request).toBeDisabled();
  expect(
    screen.queryByRole("textbox", { name: "Write a message…" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Approve closing ordinary messages" }),
  ).not.toBeInTheDocument();
  expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
    kind: "poll",
    requireNativeRequired: true,
  });
  mock.nativeGroup.mockResolvedValue(activeSnapshot({}, required));
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  expect(
    await screen.findByText("Verified encrypted group is ready"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("textbox", { name: "Write a message…" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("Ordinary sending is permanently closed."),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Approve closing ordinary messages" }),
  ).not.toBeInTheDocument();
  expect(closed).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it("fails closed if a required thread receives a different, historic or legacy transport", async () => {
  mock.nativeGroup.mockResolvedValue(
    activeSnapshot(
      {},
      {
        nativeRequired: false,
        plaintextWritesClosed: true,
        cutoverAvailable: false,
      },
    ),
  );
  render(
    <NativeGroupPanel
      ownerId={owner}
      conversationId={conversation}
      closedNative
      requiredPending
    />,
  );
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(
    screen.queryByRole("textbox", { name: "Write a message…" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Approve closing ordinary messages" }),
  ).not.toBeInTheDocument();
});

it("loads an explicitly bounded earlier window without requesting another generation or signing consent", async () => {
  const user = userEvent.setup();
  const recent = [{ seq: 51, deviceId: peer.deviceId, text: "recent fixture" }];
  mock.nativeGroup.mockResolvedValue(
    activeSnapshot({ messages: recent, hasEarlierMessages: true }),
  );
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  await user.click(
    screen.getByRole("button", { name: "Check device and refresh" }),
  );
  const earlier = await screen.findByRole("button", {
    name: "Load earlier messages",
  });
  mock.nativeGroup.mockResolvedValue(
    activeSnapshot({
      messages: [
        { seq: 1, deviceId: peer.deviceId, text: "earlier fixture" },
        ...recent,
      ],
      hasEarlierMessages: false,
    }),
  );
  await user.click(earlier);
  expect(await screen.findByText("earlier fixture")).toBeInTheDocument();
  expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
    kind: "history",
    expectedHead: head,
    historyLimit: 100,
  });
  expect(
    screen.queryByRole("button", { name: "Load earlier messages" }),
  ).not.toBeInTheDocument();
});

describe("existing mandatory encryption UI", () => {
  const policy = {
    policyId: "private-human-v1" as const,
    archiveClosedAt: "2026-12-24T18:00:00.000Z",
  };
  const archive = {
    ...policy,
    requiredAt: "2026-12-24T18:01:00.000Z",
    legacyUploadDrainUntil: "2026-12-24T18:03:00.000Z",
    predecessor: null,
  };
  const policyStatus = {
    nativeRequired: false,
    nativeRequiredLegacy: true,
    nativeRequiredLegacyArchive: archive,
    plaintextWritesClosed: true,
    nativeCutover: null,
    cutoverAvailable: false,
    cutoverBlocked: null,
    activationApprovals: [],
    activationApprovedDeviceIds: [],
    legacyUploadDrainPending: true,
  };
  it("binds a deliberate fresh request to the exact observed migration marker", async () => {
    mock.cutoverEnabled.mockReturnValue(true);
    const user = userEvent.setup(),
      base = snapshot();
    mock.nativeGroup.mockResolvedValue({
      ...base,
      status: { ...base.status, ...policyStatus },
    });
    render(
      <NativeGroupPanel
        ownerId={owner}
        conversationId={conversation}
        closedNative
        requiredLegacy
      />,
    );
    const request = await screen.findByRole("button", {
      name: "Create encrypted group",
    });
    expect(request).toBeDisabled();
    expect(
      screen.queryByRole("textbox", { name: "Write a message…" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Approve closing ordinary messages",
      }),
    ).not.toBeInTheDocument();
    expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
      kind: "poll",
      requireNativeRequiredLegacy: true,
    });
    for (const device of [peer, third]) {
      await user.click(screen.getByRole("checkbox", { name: device.deviceId }));
      await user.type(
        screen.getByLabelText(
          `${nativeGroupCopy("en").verify}: ${device.deviceId}`,
        ),
        fp,
      );
    }
    await user.click(request);
    expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
      kind: "request",
      selectedDeviceIds: [self.deviceId, peer.deviceId, third.deviceId].sort(),
      fingerprints: { [peer.deviceId]: fp, [third.deviceId]: fp },
      expectedHead: null,
      requireNativeRequiredLegacy: true,
      expectedNativeRequiredLegacyPolicy: policy,
    });
  });
  it("allows verified encrypted text, but blocks file controls until authoritative legacy upload drain ends", async () => {
    const user = userEvent.setup();
    mock.mediaEnabled.mockReturnValue(true);
    mock.nativeGroup.mockResolvedValue(activeSnapshot({}, policyStatus));
    render(
      <NativeGroupPanel
        ownerId={owner}
        conversationId={conversation}
        closedNative
        requiredLegacy
      />,
    );
    expect(
      await screen.findByText("Verified encrypted group is ready"),
    ).toBeInTheDocument();
    const attach = screen.getByRole("button", { name: "Attach a file" });
    expect(attach).toBeDisabled();
    expect(
      screen.queryByText("Ordinary sending is permanently closed."),
    ).not.toBeInTheDocument();
    const composer = screen.getByRole("textbox", { name: "Write a message…" });
    await user.type(composer, "new native text");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner, conversation, {
      kind: "send",
      text: "new native text",
      expectedHead: head,
      requireNativeRequiredLegacy: true,
      expectedNativeRequiredLegacyPolicy: policy,
    });
    mock.nativeGroup.mockResolvedValue(
      activeSnapshot(
        {},
        {
          ...policyStatus,
          legacyUploadDrainPending: false,
        },
      ),
    );
    await user.click(
      screen.getByRole("button", { name: "Check device and refresh" }),
    );
    expect(
      await screen.findByRole("button", { name: "Attach a file" }),
    ).toBeEnabled();
  });
  it("direct native route loses old draft and controls during an authoritative pre-marker freeze", async () => {
    const user = userEvent.setup();
    mock.nativeGroup.mockResolvedValue(
      activeSnapshot({
        messages: [
          {
            seq: 2,
            deviceId: peer.deviceId,
            text: "old prepolicy encrypted candidate",
          },
        ],
      }),
    );
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
    await user.click(
      screen.getByRole("button", { name: "Check device and refresh" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Write a message…" }),
      "stale draft",
    );
    mock.nativeGroup.mockRejectedValue(Error("NATIVE_REQUIRED_POLICY_PENDING"));
    await user.click(
      screen.getByRole("button", { name: "Check device and refresh" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("textbox", { name: "Write a message…" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByText("old prepolicy encrypted candidate"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Approve closing ordinary messages",
      }),
    ).not.toBeInTheDocument();
    mock.nativeGroup.mockResolvedValue(activeSnapshot({}, policyStatus));
    await user.click(
      screen.getByRole("button", { name: "Check device and refresh" }),
    );
    expect(
      await screen.findByRole("textbox", { name: "Write a message…" }),
    ).toHaveValue("");
  });
});

it("requires every fingerprint before issuing the explicit wide16 request for a converted eight-account group", async () => {
  const people = Array.from({length:8},(_,index) => {
    const ownerId=index===0?owner:"member_"+index;
    const devices=Array.from({length:2},(_,leaf)=>({expectedOwnerId:ownerId, deviceId:(index*2+leaf+1).toString(16).padStart(16,"0")}));
    return {ownerId,devices};
  });
  const actor=people[0]!.devices[0]!;
  const all=people.flatMap(person=>person.devices);
  const marker={policyId:"private-human-v1",archiveClosedAt:"2026-12-24T18:00:00.000Z"};
  const initial=snapshot();
  mock.nativeGroup.mockResolvedValue({...initial,self:actor,status:{...initial.status,eligibleMembers:people,wide16Available:true,nativeRequiredLegacy:true,nativeRequiredLegacyArchive:marker,plaintextWritesClosed:true}});
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} closedNative requiredLegacy/>);
  const request = await screen.findByRole("button",{name:"Create encrypted group"});
  for(const record of all.slice(1)) {
    fireEvent.click(screen.getByRole("checkbox",{name:new RegExp(record.deviceId)}));
    expect(request).toBeDisabled();
    fireEvent.change(screen.getByLabelText(nativeGroupCopy("en").verify+": "+record.deviceId),{target:{value:fp}});
  }
  expect(request).toBeEnabled();
  fireEvent.click(request);
  await waitFor(()=>expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,{
    kind:"request", selectedDeviceIds:all.map(x=>x.deviceId), capacityTier:"wide16",
    fingerprints:Object.fromEntries(all.slice(1).map(x=>[x.deviceId,fp])), expectedHead:null,
    requireNativeRequiredLegacy:true,expectedNativeRequiredLegacyPolicy:marker,
  }));
});

it("discards a decrypted attachment completing during a viewer switch before starting any browser download",async()=>{
 mock.mediaEnabled.mockReturnValue(true);
 const fixture=activeSnapshot({messages:[{seq:1,deviceId:peer.deviceId,text:"",attachment:{name:"private fixture.txt",size:7}}]});
 let finish!:(value:unknown)=>void;
 const pending=new Promise(resolve=>{finish=resolve;});
 mock.nativeGroup.mockResolvedValueOnce(fixture).mockReturnValueOnce(pending);
 render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
 await userEvent.click(screen.getByRole("button",{name:"Check device and refresh"}));
 await userEvent.click(await screen.findByRole("button",{name:secureRecoveryCopy("en").downloadFile}));
 expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,expect.objectContaining({kind:"downloadAttachment",seq:1}));
 await act(async()=>{setCachedViewer(cache,"different-owner");finish({...fixture,download:{name:"private fixture.txt",blob:new Blob(["private"])}});await pending;});
 expect(mock.lease).not.toHaveBeenCalled();expect(screen.queryByText("private fixture.txt")).not.toBeInTheDocument();
 expect(mock.nativeGroup).toHaveBeenCalledTimes(2);
});

it("never suggests a directory fingerprint as independent proof in a production DM", async () => {
  mock.productionDm.mockReturnValue(true);
  const base = snapshot("pending");
  mock.nativeGroup.mockResolvedValue({
    ...base,
    status: { ...base.status, eligibleMembers: eligibleMembers.slice(0, 2), roster: [self, peer] },
    peers: [{ record: peer, fingerprint: fp }],
  });
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  fireEvent.click(await screen.findByRole("button", { name: "Check device and refresh" }));
  fireEvent.click(await screen.findByText("Your device fingerprint", {selector:"summary"}));
  expect(await screen.findByRole("button", { name: "Copy fingerprint" })).toBeVisible();
  expect(screen.getByLabelText("Your device fingerprint")).toHaveValue(base.fingerprint);
  expect(screen.getByRole("textbox", { name: conversationGuide("en").code + ": Member 2" })).toHaveValue("");
  expect(screen.queryByDisplayValue(fp)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: conversationGuide("en").approve })).toBeDisabled();
  expect(mock.nativeGroup.mock.calls.every(([, , a]) => a.kind === "refresh")).toBe(true);
});

it("discloses asynchronous setup deadlines only for a new eligible request or a signed asynchronous generation", async () => {
  mock.productionDm.mockReturnValue(true);
  const base = snapshot();
  mock.nativeGroup.mockResolvedValueOnce({ ...base, status: { ...base.status, asyncSetupAvailable: true } });
  const {unmount} = render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  fireEvent.click(await screen.findByRole("button", { name: "Check device and refresh" }));
  const deadline = await screen.findByText(/up to 7 days.*up to 24 hours/);
  expect(deadline).not.toBeVisible();
  fireEvent.click(deadline.closest("details")!.querySelector("summary")!);
  expect(deadline).toBeVisible();
  expect(screen.queryByText(/signed approval to close ordinary sending/)).toBeNull();
  unmount();
  const older = snapshot("pending");
  mock.nativeGroup.mockResolvedValueOnce({ ...older, status: { ...older.status, asyncSetupAvailable: true } });
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  fireEvent.click(await screen.findByRole("button", { name: "Check device and refresh" }));
  await screen.findByText("Your device fingerprint", {selector:"summary"});
  expect(screen.queryByText(/up to 7 days/)).toBeNull();
});

it.each([true, false])("binds the signed 24-hour disclosure to its checkbox, not generic availability (async-v1=%s)", async (asyncGeneration) => {
  mock.productionDm.mockReturnValue(true);
  mock.cutoverEnabled.mockReturnValue(true);
  mock.nativeGroup.mockResolvedValue(activeSnapshot({}, { asyncSetupAvailable: true, ...(asyncGeneration ? { asyncSetup: "async-v1" } : {}) }));
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
  fireEvent.click(await screen.findByRole("button", { name: "Check device and refresh" }));
  const checkbox = await screen.findByRole("checkbox", { name: "I understand that ordinary sending cannot be reopened." });
  expect(checkbox).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Approve closing ordinary messages" })).toBeDisabled();
  if (asyncGeneration) expect(checkbox).toHaveAccessibleDescription(/signed approval.*up to 24 hours/);
  else expect(screen.queryByText(/signed approval.*up to 24 hours/)).toBeNull();
});

describe("asynchronous setup progress in production DMs", () => {
  function pendingProgress(extra: Record<string, unknown> = {}) {
    const base = snapshot("pending");
    return {
      ...base,
      status: {
        ...base.status,
        asyncSetup: "async-v1",
        eligibleMembers: eligibleMembers.slice(0, 2),
        roster: [self, peer],
        coordinatorDeviceId: self.deviceId,
        consentedDeviceIds: [self.deviceId],
        confirmedDeviceIds: [],
        publishedDeviceIds: [],
        hasPackage: false,
        plaintextWritesClosed: false,
        ...extra,
      },
    };
  }
  async function mountProgress(status: Record<string, unknown> = {}) {
    mock.productionDm.mockReturnValue(true);
    mock.nativeGroup.mockResolvedValue(pendingProgress(status));
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation} />);
    fireEvent.click(await screen.findByRole("button", { name: "Check device and refresh" }));
    return await screen.findByRole("status", {name: "Setup progress"});
  }
  function count(label: string) {
    return screen.getByText(label).nextElementSibling;
  }
  it("reports selected-device setup counts without displaying recipient presence or treating progress as encryption readiness", async () => {
    await mountProgress();
    expect(count("Signed consents recorded")).toHaveTextContent("1/2");
    expect(count("Public key packages deposited")).toHaveTextContent("0/1");
    expect(count("Group confirmations recorded")).toHaveTextContent("0/2");
    expect(screen.getByText(/leave and return at different times/)).toHaveTextContent(/do not prove device trust or that encryption is ready/);
    expect(screen.queryByText("A key package has expired.", {exact: false})).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Send"})).not.toBeInTheDocument();
    expect(mock.nativeGroup.mock.calls.every(([, , action]) => action.kind === "refresh")).toBe(true);
  });

  it("warns when every expected package is deposited but no longer live, and leaves restart explicit", async () => {
    await mountProgress({
      consentedDeviceIds: [self.deviceId, peer.deviceId],
      publishedDeviceIds: [peer.deviceId],
    });
    expect(count("Signed consents recorded")).toHaveTextContent("2/2");
    expect(count("Public key packages deposited")).toHaveTextContent("1/1");
    expect(screen.getByText(/A key package has expired/)).toHaveTextContent(/cannot be renewed.*Restart setup explicitly/);
    expect(mock.nativeGroup.mock.calls.every(([, , action]) => action.kind === "refresh")).toBe(true);
  });

  it("does not claim expiration when a deposited package is still live", async () => {
    await mountProgress({
      consentedDeviceIds: [self.deviceId, peer.deviceId],
      publishedDeviceIds: [peer.deviceId],
      hasPackage: true,
    });
    expect(count("Public key packages deposited")).toHaveTextContent("1/1");
    expect(screen.queryByText(/A key package has expired/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", {name: "Send"})).not.toBeInTheDocument();
  });

  it("reports quarantined group confirmations without mistaking consumed packages for expired packages", async () => {
    await mountProgress({
      state: "quarantined",
      consentedDeviceIds: [self.deviceId, peer.deviceId],
      publishedDeviceIds: [peer.deviceId],
      confirmedDeviceIds: [peer.deviceId],
    });
    expect(count("Group confirmations recorded")).toHaveTextContent("1/2");
    expect(screen.queryByText(/A key package has expired/)).not.toBeInTheDocument();
    expect(mock.nativeGroup.mock.calls.every(([, , action]) => action.kind === "refresh")).toBe(true);
  });
});

describe("account-wide encryption setup", () => {
  const members = [{ ownerId: owner, devices: [self] }, {ownerId: peer.expectedOwnerId, devices: [peer]}];
  const accountConfigured = () => {
    mock.productionDm.mockReturnValue(true);
    mock.accountAdmission.mockResolvedValue({eligible:true, acceptingNew:true, mode:"ready", accountWideDm:true});
  };
  const pair = (kind: "unrequested" | "pending", trusted: boolean) => {
    const base = snapshot(kind);
    return {...base, pinnedDeviceIds: trusted ? [peer.deviceId] : [], status:{...base.status, eligibleMembers:members, roster: kind==="pending"?[self,peer]:[], asyncSetupAvailable:true, ...(kind==="pending"?{asyncSetup:"async-v1"}:{})}};
  };
  it("uses the only eligible peer automatically but never supplies their advertised key as proof", async () => {
    accountConfigured();
    mock.nativeGroup.mockResolvedValue(pair("unrequested", false));
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
    expect(await screen.findByRole("textbox",{name:conversationGuide("en").code+": Member 2"})).toHaveValue("");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="poll")).toBe(true);
  });
  it("starts automatically only with an exact previously pinned peer and explicit account defaults", async () => {
    accountConfigured();
    mock.nativeGroup.mockResolvedValueOnce(pair("unrequested", true))
      .mockResolvedValue(pair("pending", true));
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,{
      kind:"request",selectedDeviceIds:[self.deviceId,peer.deviceId], fingerprints:{}, expectedHead:null
    }));
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,{
      kind:"consent", fingerprints:{}, expectedHead:head
    }));
    expect(mock.nativeGroup.mock.calls.some(([, , a])=>a.kind==="approveCutover")).toBe(false);
  });
  it("starts a mandatory first conversation after explicit local first-use onboarding, without a public-code field", async () => {
    mock.productionDm.mockReturnValue(true);
    const base=pair("unrequested", false);
    const fresh = {...base, tofuEnabled: true, trustedDeviceIds: [], firstUseDeviceIds: [peer.deviceId],
      status:{...base.status, nativeRequiredLegacy:true, plaintextWritesClosed:true}};
    mock.nativeGroup.mockResolvedValue(fresh);
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation} closedNative requiredLegacy/>);
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,{
      kind:"request",selectedDeviceIds:[self.deviceId,peer.deviceId], fingerprints:{}, firstUseDeviceIds:[peer.deviceId], expectedHead:null, requireNativeRequiredLegacy:true
    }));
    expect(screen.queryByRole("textbox",{name:conversationGuide("en").code+": Member 2"})).toBeNull();
    expect(screen.getByText("First-contact trust")).toBeVisible();
  });
  it("automatically selects only the designated first-contact leaf even with extra registered devices", async () => {
    mock.productionDm.mockReturnValue(true);
    const base=pair("unrequested", false);
    mock.nativeGroup.mockResolvedValue({...base, tofuEnabled:true, firstUseDeviceIds:[peer.deviceId], trustedDeviceIds:[],
      status:{...base.status, nativeRequiredLegacy:true, plaintextWritesClosed:true, eligibleMembers:[
        {ownerId:owner,devices:[self,secondSelf]}, {ownerId:peer.expectedOwnerId,devices:[peer,record(peer.expectedOwnerId,"f")]}
      ]}});
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation} closedNative requiredLegacy/>);
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,{
      kind:"request",selectedDeviceIds:[self.deviceId,peer.deviceId], fingerprints:{}, firstUseDeviceIds:[peer.deviceId], expectedHead:null, requireNativeRequiredLegacy:true
    }));
    expect(mock.nativeGroup.mock.calls.filter(([, , a])=>a.kind==="request")).toHaveLength(1);
  });
  it("warns and never automatically accepts a changed contact key", async () => {
    accountConfigured();
    mock.nativeGroup.mockResolvedValue({...pair("unrequested", false), tofuEnabled:true, firstUseDeviceIds:[], changedDeviceIds:[peer.deviceId]});
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
    expect(await screen.findByText("Contact key changed")).toBeVisible();
    expect(screen.getByRole("textbox",{name:conversationGuide("en").code+": Member 2"})).toHaveValue("");
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="poll")).toBe(true);
  });
  it("warns before selecting any changed device when every current identity for the contact is new", async () => {
    accountConfigured();
    const base=pair("unrequested", false), alternate=record(peer.expectedOwnerId,"f");
    mock.nativeGroup.mockResolvedValue({...base, tofuEnabled:true, firstUseDeviceIds:[], changedDeviceIds:[peer.deviceId,alternate.deviceId],
      status:{...base.status,eligibleMembers:[{ownerId:owner,devices:[self]},{ownerId:peer.expectedOwnerId,devices:[peer,alternate]}]}});
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
    expect(await screen.findByText("Contact key changed")).toBeVisible();
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="poll")).toBe(true);
  });
  it("keeps irreversible cutover explicit but avoids redundant per-room acknowledgement checkbox for the new account preference", async () => {
    accountConfigured();
    mock.cutoverEnabled.mockReturnValue(true);
    mock.nativeGroup.mockResolvedValue(activeSnapshot({pinnedDeviceIds:[peer.deviceId]},{
      eligibleMembers:members,roster:[self,peer], asyncSetupAvailable:true, asyncSetup:"async-v1"
    }));
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
    const approve = await screen.findByRole("button",{name:"Approve closing ordinary messages"});
    expect(approve).toBeEnabled();
    expect(screen.getByText(/Old ordinary messages remain server-readable/)).toBeVisible();
    expect(screen.queryByRole("checkbox",{name:"I understand that ordinary sending cannot be reopened."})).toBeNull();
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="poll")).toBe(true);
    fireEvent.click(approve);
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,closureAction));
  });
  it("does not automatically start for former per-room consent or a different device", async () => {
    mock.productionDm.mockReturnValue(true);
    mock.nativeGroup.mockResolvedValue(pair("unrequested", true));
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalled());
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="refresh")).toBe(true);
    expect(screen.queryByRole("textbox",{name:conversationGuide("en").code+": Member 2"})).toBeNull();
  });
});


it("makes a stale-login generation request recoverable without automatically replaying its persisted intent", async () => {
  mock.productionDm.mockReturnValue(true);
  mock.stepUp.mockResolvedValue(true);
  mock.nativeGroup.mockResolvedValue({...snapshot(),transitionPending:true,locallyBlocked:true,requestNeedsStepUp:true});
  render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
  fireEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
  const confirm=await screen.findByRole("button",{name:"Confirm identity"});
  fireEvent.click(confirm);
  await waitFor(()=>expect(mock.stepUp).toHaveBeenCalledOnce());
  await waitFor(()=>expect(screen.queryByRole("button",{name:"Confirm identity"})).toBeNull());
  expect(mock.nativeGroup).toHaveBeenCalledTimes(1);
  fireEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
  await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledTimes(2));
  expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="refresh")).toBe(true);
});

it("keeps a file selection local until explicitly sent, and rejects it after a roster generation changes", async()=>{
 mock.mediaEnabled.mockReturnValue(true);
 mock.nativeGroup.mockResolvedValue(activeSnapshot());
 const mounted=render(<NativeGroupPanel ownerId={owner} conversationId={conversation}/>);
 fireEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
 await screen.findByRole("button",{name:"Attach a file"});
 const file=new File(["opaque fixture"],"private-note.txt");
 const input=()=>mounted.container.querySelector('input[type="file"]') as HTMLInputElement;
 fireEvent.change(input(),{target:{files:[file]}});
 expect(await screen.findByText(file.name)).toBeVisible();
 expect(mock.nativeGroup.mock.calls.every(([, , action])=>action.kind!=="sendAttachment")).toBe(true);
 const nextHead={...head,generation:2,groupId:"icmls_"+"b".repeat(32),rosterHash:"B".repeat(43)};
 mock.nativeGroup.mockResolvedValue(activeSnapshot({},{restartFrom:nextHead}));
 fireEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
 await waitFor(()=>expect(screen.queryByText(file.name)).toBeNull());
 expect(mock.nativeGroup.mock.calls.every(([, , action])=>action.kind!=="sendAttachment")).toBe(true);
 await screen.findByRole("button",{name:"Attach a file"});
 fireEvent.change(input(),{target:{files:[file]}});
 const preview=await screen.findByRole("group",{name:"Encrypted attachments"});
 const send=screen.getByRole("button",{name:"Send: Encrypted attachments"});
 expect(preview).toContainElement(send);
 fireEvent.click(send);
 await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,expect.objectContaining({kind:"sendAttachment",expectedHead:nextHead,file})));
});

it("uses exact local peer verification for a private group without DM autostart or sender selection",async()=>{
 mock.productionDm.mockReturnValue(true);
 const fixture=snapshot(), list=[self,peer,third];
 mock.nativeGroup.mockResolvedValue({...fixture,status:{...fixture.status,eligibleMembers:list.map(r=>({ownerId:r.expectedOwnerId,devices:[r]}))},pinnedDeviceIds:[peer.deviceId]});
 render(<NativeGroupPanel ownerId={owner} conversationId={conversation} productionGroup participants={[
   {id:owner,name:"Same",username:"owner"},{id:peer.expectedOwnerId,name:"Same",username:null},{id:third.expectedOwnerId,name:"Same",username:null}]}/>);
 const request=await screen.findByRole("button",{name:conversationGuide("en").start});
 expect(mock.accountAdmission).not.toHaveBeenCalled();
 expect(request).toBeDisabled();
 expect(screen.queryByLabelText(conversationGuide("en").code+": Same · Member 2")).toBeNull();
 fireEvent.change(screen.getByLabelText(conversationGuide("en").code+": Same · Member 3"),{target:{value:fp}});
 expect(request).toBeEnabled();
 expect(screen.getByText(third.expectedOwnerId)).not.toBeVisible();
 fireEvent.click(screen.getByText(third.expectedOwnerId).closest("details")!.querySelector("summary")!);
 expect(screen.getByText(third.expectedOwnerId)).toBeVisible();
 fireEvent.click(request);
 await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,expect.objectContaining({kind:"request",selectedDeviceIds:list.map(d=>d.deviceId).sort(),fingerprints:{[third.deviceId]:fp}})));
});

it("guides setup from verified local state rather than a server approval alone",async()=>{
 mock.productionDm.mockReturnValue(true);
 mock.nativeGroup.mockResolvedValue(activeSnapshot({locallyVerified:false,canSend:false},{plaintextWritesClosed:true}));
 render(<NativeGroupPanel ownerId={owner} conversationId={conversation} closedNative/>);
 expect((await screen.findByText("Your browser")).closest("li")).toHaveAttribute("aria-current","step");
 fireEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
 await waitFor(()=>expect(screen.getByText("Check devices",{selector:"li"})).toHaveAttribute("aria-current","step"));
 expect(screen.queryByRole("heading",{name:"Encrypted-only conversation"})).toBeNull();
 expect(screen.queryByRole("textbox",{name:"Write a message…"})).toBeNull();
});

describe("compact production contact setup", () => {
  const alternate = record(peer.expectedOwnerId,"f"), code2 = "G".repeat(42) + "A";
  async function mount({pins = [], peerDevices = [peer, alternate], duplicate = false}: {pins?:string[];peerDevices?:typeof peer[];duplicate?:boolean}={}) {
    mock.productionDm.mockReturnValue(true);
    const base = snapshot();
    mock.nativeGroup.mockResolvedValue({...base,pinnedDeviceIds:pins,
      status:{...base.status,eligibleMembers:[
        {ownerId:owner,devices:[self,secondSelf]}, {ownerId:peer.expectedOwnerId,devices:peerDevices}
      ]}, restartCandidates: [{record:peer,fingerprint:fp},{record:alternate,fingerprint:duplicate?fp:code2}],
    });
    render(<NativeGroupPanel ownerId={owner} conversationId={conversation} participants={[
      {id:owner,name:"Alex",username:"alex"},{id:peer.expectedOwnerId,name:"Rina",username:"rina"}
    ]}/>);
    fireEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
  }
  it("uses a single contact field and selects only the exact independently supplied code for that account",async()=>{
    await mount();
    const input=await screen.findByRole("textbox",{name:"Public device code: Rina (@rina)"});
    expect(input).toHaveValue("");
    expect(screen.getByText(peer.deviceId)).not.toBeVisible();
    expect(screen.getByText(peer.expectedOwnerId)).not.toBeVisible();
    const start=screen.getByRole("button",{name:"Start verification"});
    expect(start).toBeDisabled();
    fireEvent.change(input,{target:{value:"A".repeat(43)}});
    expect(input).toHaveAttribute("aria-invalid","true");
    expect(start).toBeDisabled();
    fireEvent.change(input,{target:{value:code2}});
    expect(start).toBeEnabled();
    expect(screen.getByRole("textbox",{name:"Public device code: Rina (@rina) · Device 2"})).toHaveValue(code2);
    fireEvent.click(start);
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,{
      kind:"request",selectedDeviceIds:[self.deviceId,alternate.deviceId], fingerprints:{[alternate.deviceId]:code2},expectedHead:null,
    }));
  });
  it("does not accept an ambiguous public code or a recovery file as proof",async()=>{
    await mount({duplicate:true});
    const input=await screen.findByRole("textbox",{name:"Public device code: Rina (@rina)"});
    fireEvent.change(input,{target:{value:fp}});
    expect(input).toHaveAttribute("aria-invalid","true");
    fireEvent.change(input,{target:{value:"X".repeat(60)}});
    expect(input).toHaveValue("");
    expect(screen.getByRole("button",{name:"Start verification"})).toBeDisabled();
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="refresh")).toBe(true);
  });
  it("reuses just the one exact pin; other registered devices require a deliberate selection and new proof",async()=>{
    await mount({pins:[peer.deviceId]});
    const start=await screen.findByRole("button",{name:"Start verification"});
    expect(start).toBeEnabled();
    fireEvent.click(screen.getByText("Choose devices manually"));
    expect(screen.getByRole("checkbox",{name:new RegExp(peer.deviceId)})).toBeChecked();
    const extra=screen.getByRole("checkbox",{name:new RegExp(alternate.deviceId)});
    expect(extra).not.toBeChecked();
    fireEvent.click(extra);
    expect(start).toBeDisabled();
    expect(screen.getByRole("textbox",{name:"Public device code: Rina (@rina) · Device 2"})).toHaveValue("");
    fireEvent.click(extra);
    fireEvent.click(start);
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenLastCalledWith(owner,conversation,{
      kind:"request",selectedDeviceIds:[self.deviceId,peer.deviceId],fingerprints:{},expectedHead:null,
    }));
  });
  it("tells the sender whose setup is missing without requesting or enabling plaintext",async()=>{
    await mount({peerDevices:[]});
    expect(await screen.findByText(/Ask this person to set up their key/)).toHaveTextContent("Rina (@rina)");
    expect(screen.getByRole("button",{name:"Start verification"})).toBeDisabled();
    expect(screen.queryByRole("button",{name:"Send"})).toBeNull();
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="refresh")).toBe(true);
  });
  it("does not duplicate the standalone document's key management link",async()=>{
    window.history.replaceState(null,"","/secure-messages?conversation=example&native=true&thread=true");
    try {
      mount(); await screen.findByText("Choose devices manually");
      expect(screen.queryByRole("link",{name:"Manage my key"})).toBeNull();
    } finally { window.history.replaceState(null,"","/"); }
  });
});

describe("mandatory account recovery entrance", () => {
  const unset = {required:true,configured:false,publicKey:null};
  const configured = {required:true,configured:true,publicKey:"fixture-root"};
  const props={ownerId:owner,conversationId:conversation};
  const href="/secure-messages?native=true&devices=true";
  beforeEach(() => {
    mock.productionDm.mockReturnValue(true);
    mock.nativeGroup.mockResolvedValue(snapshot());
  });

  it.each([false,true])("stops all group setup/polling while the account has no recovery key (local device=%s)", async localReady => {
    mock.recoveryStatus.mockResolvedValue(unset);
    mock.localDevice.mockResolvedValue(localReady ? {deviceId:self.deviceId,state:"ready"} : null);
    render(<NativeGroupPanel {...props} productionGroup closedNative/>);
    expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href",href);
    expect(mock.recoveryStatus).toHaveBeenCalledExactlyOnceWith(owner,expect.any(AbortSignal));
    expect(mock.nativeGroup).not.toHaveBeenCalled();
    expect(mock.accountAdmission).not.toHaveBeenCalled();expect(mock.eventHandler).toBeUndefined();
    expect(screen.queryByRole("button",{name:"Send"})).toBeNull();
  });

  it.each([null,{deviceId:self.deviceId,state:"pending"}])("redirects an enrolled account with a missing or incomplete local identity to key setup (%j)", async local => {
    mock.recoveryStatus.mockResolvedValue(configured);mock.localDevice.mockResolvedValue(local);
    render(<NativeGroupPanel {...props} closedNative/>);
    expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href",href);
    expect(mock.localDevice).toHaveBeenCalledExactlyOnceWith(owner);
    expect(mock.nativeGroup).not.toHaveBeenCalled();
    expect(mock.eventHandler).toBeUndefined();
    expect(screen.queryByRole("button",{name:"Check device and refresh"})).toBeNull();
  });

  it.each(["policy","local"] as const)("fails closed if %s cannot be read and retries only after a click", async source => {
    mock.recoveryStatus.mockResolvedValue(configured);
    (source==="policy" ? mock.recoveryStatus : mock.localDevice).mockRejectedValueOnce(Error("offline"));
    render(<NativeGroupPanel {...props} productionGroup/>);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("link",{name:"Manage my key"})).toHaveAttribute("href",href);
    expect(mock.nativeGroup).not.toHaveBeenCalled();expect(mock.eventHandler).toBeUndefined();
    await userEvent.click(screen.getByRole("button",{name:"Try again"}));
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,{kind:"poll"}));
    expect(mock.recoveryStatus).toHaveBeenCalledTimes(2);
    expect(mock.nativeGroup.mock.calls.every(([, , a])=>a.kind==="poll")).toBe(true);
  });

  it("allows an OFF-policy production fixture after that authenticated status is confirmed", async () => {
    render(<NativeGroupPanel {...props}/>);
    expect(await screen.findByRole("button",{name:"Check device and refresh"})).toBeVisible();
    expect(mock.recoveryStatus).toHaveBeenCalledOnce();
    expect(mock.localDevice).not.toHaveBeenCalled();
    expect(mock.nativeGroup).not.toHaveBeenCalled();
  });

  it("allows a configured account only after inspection confirms a ready local device, not just public status", async () => {
    mock.recoveryStatus.mockResolvedValue(configured);
    let resolve!: (v:{deviceId:string;state:string})=>void;
    mock.localDevice.mockReturnValue(new Promise(res=>resolve=res));
    render(<NativeGroupPanel {...props} productionGroup/>);
    await waitFor(()=>expect(mock.localDevice).toHaveBeenCalledOnce());
    expect(mock.eventHandler).toBeUndefined();
    expect(mock.nativeGroup).not.toHaveBeenCalled();
    await act(async()=>resolve({deviceId:self.deviceId,state:"ready"}));
    await waitFor(()=>expect(mock.nativeGroup).toHaveBeenCalledWith(owner,conversation,{kind:"poll"}));
    expect(mock.recoveryStatus).toHaveBeenCalledOnce();
  });

  it("discards obsolete account responses on switch", async () => {
    let resolve!: (v:typeof configured)=>void;
    mock.recoveryStatus.mockReturnValue(new Promise(res=>resolve=res));
    const r=render(<NativeGroupPanel {...props} productionGroup/>);
    await waitFor(()=>expect(mock.recoveryStatus).toHaveBeenCalledOnce());
    await act(async()=>setCachedViewer(cache,"other-account"));
    expect(r.container).toBeEmptyDOMElement();
    expect(mock.recoveryStatus.mock.calls[0]![1].aborted).toBe(true);
    await act(async()=>resolve(configured));
    expect(mock.localDevice).not.toHaveBeenCalled();expect(mock.nativeGroup).not.toHaveBeenCalled();
  });

  it("exits the entire crypto panel on recovery-required from a later write and never replays it", async () => {
    mock.nativeGroup.mockRejectedValueOnce(Error("NATIVE_ACCOUNT_RECOVERY_REQUIRED"));
    render(<NativeGroupPanel {...props}/>);
    await userEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
    expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href",href);
    expect(mock.nativeGroup).toHaveBeenCalledExactlyOnceWith(owner,conversation,{kind:"refresh"});
    mock.recoveryStatus.mockResolvedValue(unset);
    act(()=>mock.eventHandler?.({type:"native-mls-hint"}));
    expect(mock.nativeGroup).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button",{name:"Try again"}));
    expect(await screen.findByRole("link",{name:"Set up my key"})).toBeVisible();
    expect(mock.recoveryStatus).toHaveBeenCalledTimes(2);
    expect(mock.nativeGroup).toHaveBeenCalledTimes(1);
  });
});
