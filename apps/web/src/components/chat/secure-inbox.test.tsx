import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import type { SecureConversationStatus } from "@/lib/e2ee/conversation-status";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import type { OpenSecureChatOptions, SecureChat, VerificationView } from "@/lib/e2ee/matrix";
import { SecureInbox } from "./secure-inbox";

const open = vi.hoisted(() => vi.fn());
vi.mock("@/lib/e2ee/matrix", () => ({openSecureChat: open}));
const server = "https://matrix.example.test";
const alice = "@alice:example.test", bob = "@bob:example.test";
const copy = {...secureRecoveryCopy("en"),...secureInboxCopy("en")};
const room = { id: "!pair", name: "Private conversation", membership: "join" as const, peerUserId: bob, peerUserIds: [bob] };
let mappedSnapshot:SecureConversationStatus|null=null;
const session = () => ({userId: alice, close: vi.fn().mockResolvedValue(undefined), rooms: vi.fn<SecureChat["rooms"]>(() => [room]),
  createRoom: vi.fn().mockResolvedValue(room.id), acceptInvite: vi.fn().mockResolvedValue(undefined), preflight: vi.fn().mockResolvedValue(undefined),
  sendText: vi.fn().mockResolvedValue(undefined), messages: vi.fn().mockResolvedValue([{id:"m1",body:"Private text",sender:bob}]),
  recoveryStatus: vi.fn().mockResolvedValue({hasKey:true,hasBackup:true,ready:true,confirmed:true}),setupRecovery:vi.fn(),acknowledgeRecoverySaved:vi.fn(),restoreRecovery:vi.fn(),resetAccount:vi.fn(),lookupPeer:vi.fn(),
  createGroup:vi.fn().mockResolvedValue(room.id),sendAttachment:vi.fn().mockResolvedValue(undefined),downloadAttachment:vi.fn(),
  activateMappedConversation:vi.fn().mockResolvedValue(undefined),restartMappedConversation:vi.fn().mockResolvedValue(undefined),mappedConversationStatus:vi.fn(()=>mappedSnapshot),refreshMappedConversation:vi.fn<()=>Promise<SecureConversationStatus>>(),
  startVerification: vi.fn().mockResolvedValue(undefined), verifyOwnDevice: vi.fn().mockResolvedValue(undefined), verificationAction: vi.fn().mockResolvedValue(undefined),
} satisfies SecureChat);
let chat = session(); let options: OpenSecureChatOptions;
function mount(owner = "first", boundAccount = false, mappedConversationId?:string) {
  const node = (id: string) => <I18nProvider><SecureInbox incommonUserId={id} homeserverUrl={server} boundAccount={boundAccount} mappedConversationId={mappedConversationId}/></I18nProvider>;
  const view = render(node(owner)); return { ...view, switchAccount: (id: string) => view.rerender(node(id)) };
}
function begin() {
  fireEvent.change(screen.getByLabelText(copy.identity), {target:{value:alice}});
  fireEvent.change(screen.getByLabelText("Password"), {target:{value:"matrix-only-secret"}});
  fireEvent.click(screen.getByRole("button", {name:"Sign In"}));
}
async function selectRoom() { begin(); fireEvent.click(await screen.findByRole("button",{name:room.name})); }
beforeEach(() => {
  localStorage.setItem("incommon:language","en");mappedSnapshot=null; chat = session();
  open.mockImplementation(async (arg: OpenSecureChatOptions) => {options = arg; return chat;});
});
afterEach(() => {vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();});
describe("separate encrypted inbox", () => {
  it("makes the limit of encryption visible before collecting any credentials, and never starts automatically", () => {
    mount(); expect(screen.getByText(copy.contentBoundary)).toBeVisible(); expect(screen.getByText(server)).toBeVisible();
    expect(open).not.toHaveBeenCalled(); expect(screen.queryByRole("textbox",{name:/homeserver/i})).not.toBeInTheDocument();
  });
  it("uses an explicit separate Matrix login and never stores passwords or drafts in web storage", async () => {
    mount(); await selectRoom(); await screen.findByText("Private text");
    expect(open).toHaveBeenCalledOnce(); expect(options).toMatchObject({homeserverUrl:server, incommonUserId:"first", username:alice, password:"matrix-only-secret"});
    fireEvent.change(screen.getByRole("textbox",{name:"Write a message…"}), {target:{value:"draft only here"}});
    expect(JSON.stringify(localStorage)+JSON.stringify(sessionStorage)).not.toMatch(/draft only here|matrix-only-secret|Private text/);
    fireEvent.click(screen.getByRole("button",{name:copy.signOut}));
    expect(screen.queryByText("Private text")).not.toBeInTheDocument(); expect(options.signal?.aborted).toBe(true);
    expect(chat.close).toHaveBeenCalledOnce();
  });
  it("blocks outgoing messages in an untrusted room without hiding independently authenticated history", async () => {
    chat.preflight.mockRejectedValueOnce(new Error("unverified")); mount(); await selectRoom();
    expect(await screen.findByText(copy.blocked)).toBeVisible(); expect(chat.messages).toHaveBeenCalled();expect(screen.getByText("Private text")).toBeVisible();
    expect(screen.getByRole("button",{name:"Send"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Try again"})); await screen.findByText(copy.ready);
    fireEvent.change(screen.getByRole("textbox",{name:"Write a message…"}),{target:{value:"must not leave"}});
    chat.sendText.mockRejectedValueOnce(new Error("unsupported-room"));
    fireEvent.click(screen.getByRole("button",{name:"Send"})); expect(await screen.findByRole("alert")).toHaveTextContent(copy.blocked);
    expect(chat.sendText).toHaveBeenCalledOnce();expect(screen.getByRole("button",{name:"Send"})).toBeDisabled();
  });
  it("does not restore the verified status from cached trust after a real send refusal", async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      mount(); await selectRoom(); await screen.findByText(copy.ready);
      const input = screen.getByRole("textbox", { name: copy.write });
      fireEvent.change(input, {target:{value:"keep this private"}});
      // A timeline read is due, but the display-only trust cache has not expired.
      now += 5_000;
      chat.sendText.mockRejectedValueOnce(new Error("unverified"));
      fireEvent.click(screen.getByRole("button",{name:copy.send}));
      await waitFor(() => expect(chat.messages).toHaveBeenCalledTimes(2));
      expect(chat.preflight).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(copy.ready)).not.toBeInTheDocument();
      expect(screen.getByRole("button",{name:copy.send})).toBeDisabled();
      expect(input).toHaveValue("keep this private");
      fireEvent.click(screen.getByRole("button",{name:copy.retry}));
      await screen.findByText(copy.ready);
      expect(chat.preflight).toHaveBeenCalledTimes(2);
      expect(chat.sendText).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button",{name:copy.send})).toBeEnabled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally { clock.mockRestore(); }
  });
  it("ignores an older successful check that completes after a send refusal", async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      mount(); await selectRoom(); await screen.findByText(copy.ready);
      const input = screen.getByRole("textbox", { name: copy.write });
      fireEvent.change(input, {target:{value:"never sent by ordinary chat"}});
      let finish!: () => void;
      chat.preflight.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
      now += 20_000;
      act(()=>options.onChange?.());
      await waitFor(()=>expect(chat.preflight).toHaveBeenCalledTimes(2));
      chat.sendText.mockRejectedValueOnce(new Error("unverified"));
      fireEvent.click(screen.getByRole("button",{name:copy.send}));
      await screen.findByRole("alert");
      await act(async()=>finish());
      expect(screen.queryByText(copy.ready)).not.toBeInTheDocument();
      expect(screen.getByRole("button",{name:copy.send})).toBeDisabled();
      expect(input).toHaveValue("never sent by ordinary chat");
      fireEvent.click(screen.getByRole("button",{name:copy.retry}));
      await screen.findByText(copy.ready);
      expect(chat.preflight).toHaveBeenCalledTimes(3);
      expect(chat.sendText).toHaveBeenCalledTimes(1);
    } finally { clock.mockRestore(); }
  });
  it("coalesces a burst of sync hints without repeatedly requesting device keys",async()=>{mount();await selectRoom();await screen.findByText(copy.ready);const count=chat.preflight.mock.calls.length;act(()=>{for(let i=0;i<50;i++)options.onChange?.();});expect(chat.preflight).toHaveBeenCalledTimes(count);expect(chat.messages).toHaveBeenCalledTimes(1);});
  it("clears the draft after confirmed send and never mirrors the text to legacy chat", async () => {
    mount(); await selectRoom(); await screen.findByText(copy.ready);
    const input=screen.getByRole("textbox",{name:"Write a message…"}); fireEvent.change(input,{target:{value:"new secret"}});
    fireEvent.click(screen.getByRole("button",{name:"Send"})); await waitFor(()=>expect(chat.sendText).toHaveBeenCalledWith(room.id,"new secret"));
    await waitFor(()=>expect(input).toHaveValue("")); expect(chat.sendText).toHaveBeenCalledTimes(1);
  });
  it("requires seven displayed symbols and an explicit transaction-bound confirmation", async () => {
    mount(); begin(); await screen.findByRole("button",{name:room.name});
    const symbols: [string,string][] = [["🐶","Dog"],["🐱","Cat"],["🦁","Lion"],["🐎","Horse"],["🦄","Unicorn"],["🐷","Pig"],["🐘","Elephant"]];
    const event: VerificationView = {phase:"compare",peer:bob,incoming:true,emoji:symbols,transaction:"one"};
    act(()=>options.onVerification?.({...event,emoji:symbols.slice(1)})); expect(screen.queryByRole("button",{name:copy.match})).not.toBeInTheDocument();
    act(()=>options.onVerification?.({...event,transaction:undefined})); expect(screen.queryByRole("button",{name:copy.match})).not.toBeInTheDocument();
    act(()=>options.onVerification?.(event)); expect(screen.getByText(copy.compare)).toBeVisible(); expect(screen.getByText("Elephant")).toBeVisible();
    expect(chat.verificationAction).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button",{name:copy.match}));
    await waitFor(()=>expect(chat.verificationAction).toHaveBeenCalledWith("confirm","one"));
  });
  it("does not accept an invitation on select and does not read it before acceptance", async () => {
    chat.rooms.mockReturnValue([{...room,membership:"invite"}]); mount();begin();
    fireEvent.click(await screen.findByRole("button",{name:/Private conversation/}));
    expect(chat.acceptInvite).not.toHaveBeenCalled(); expect(chat.messages).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Accept"})); await waitFor(()=>expect(chat.acceptInvite).toHaveBeenCalledWith(room.id));
  });
  it("drops an in-flight sign-in after the Incommon account switches", async () => {
    let resolve!: (session: SecureChat)=>void;
    open.mockImplementation((arg: OpenSecureChatOptions) => {options=arg;return new Promise<SecureChat>(r=>{resolve=r;});});
    const view=mount();begin();await waitFor(()=>expect(open).toHaveBeenCalledOnce());view.switchAccount("next");
    expect(options.signal?.aborted).toBe(true); await act(async()=>resolve(chat)); expect(chat.close).toHaveBeenCalledOnce();
    expect(screen.queryByText(alice)).not.toBeInTheDocument(); expect(screen.getByLabelText("Password")).toHaveValue("");
  });
  it("hides former device content on browser pagehide", async () => {
    mount(); await selectRoom(); await screen.findByText("Private text");
    act(()=>window.dispatchEvent(new Event("pagehide"))); expect(screen.queryByText("Private text")).not.toBeInTheDocument();
    expect(options.signal?.aborted).toBe(true); expect(chat.close).toHaveBeenCalledOnce();
  });
  it("only connects a new bound device after an explicit retry and never submits Matrix credentials", async () => {
    open.mockRejectedValueOnce(new Error("device-binding-invalid"));mount("first",true);
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();fireEvent.click(screen.getByRole("button",{name:copy.signIn}));
    const retry=await screen.findByRole("button",{name:copy.newDevice});expect(open).toHaveBeenCalledTimes(1);expect(open.mock.calls[0]?.[0]).not.toHaveProperty("newDevice");
    fireEvent.click(retry);await screen.findByRole("button",{name:room.name});expect(options).toMatchObject({bound:true,newDevice:true});
    expect(options).not.toHaveProperty("password");expect(options).not.toHaveProperty("username");
  });
  it("resolves bound group members by handle, never by arbitrary Matrix ID", async () => {
    mount("first",true);fireEvent.click(screen.getByRole("button",{name:copy.signIn}));const names=await screen.findByLabelText(copy.handles);
    fireEvent.change(names,{target:{value:"@bob:other.test"}});fireEvent.click(screen.getByRole("button",{name:copy.newRoom}));
    expect(await screen.findByRole("alert")).toHaveTextContent(copy.recipientsError);expect(chat.lookupPeer).not.toHaveBeenCalled();
    chat.lookupPeer.mockImplementation(async (name:string)=>"@"+name+":example.test");fireEvent.change(names,{target:{value:"@bob, @cora"}});
    fireEvent.click(screen.getByRole("button",{name:copy.newRoom}));await waitFor(()=>expect(chat.createGroup).toHaveBeenCalledWith([bob,"@cora:example.test"]));expect(chat.createRoom).not.toHaveBeenCalled();
  });
  it("never fetches attachment data automatically; clears room UI on account revocation", async () => {
    chat.messages.mockResolvedValue([{id:"e",sender:bob,body:"",attachment:{name:"diagram.png",size:12,mime:"image/png"}}]);
    mount();await selectRoom();expect(await screen.findByRole("button",{name:/Download file.*diagram/})).toBeVisible();
    expect(chat.downloadAttachment).not.toHaveBeenCalled();expect(screen.queryByRole("img")).not.toBeInTheDocument();
    act(()=>options.onClosed?.());expect(screen.queryByRole("button",{name:/diagram/})).not.toBeInTheDocument();expect(screen.getByLabelText("Password")).toHaveValue("");
  });
  it("only sends a selected file on explicit send and never posts its filename as plain text", async () => {
    mount();await selectRoom();await screen.findByText(copy.ready);
    const picker=screen.getByLabelText(copy.attachment);fireEvent.change(picker,{target:{files:[new File([],"empty.bin")]}});expect(screen.getByRole("alert")).toHaveTextContent(copy.sizeError);
    const file=new File(["abc"],"diagram.txt",{type:"text/plain"});fireEvent.change(picker,{target:{files:[file]}});expect(chat.sendAttachment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:copy.send}));await waitFor(()=>expect(chat.sendAttachment).toHaveBeenCalledWith(room.id,file));expect(chat.sendText).not.toHaveBeenCalled();
  });
  it("displays recovered text only after opt-in, with a provenance warning and no attachment action",async()=>{
    const recovered={id:"restored",body:"from backup",sender:bob,recovered:true,attachment:{name:"never-open.png",size:1,mime:"image/png"}};
    chat.messages.mockResolvedValue([recovered]);mount();await selectRoom();await screen.findByText(copy.ready);
    expect(screen.queryByText("from backup")).not.toBeInTheDocument();const toggle=screen.getByLabelText(copy.showRecovered);expect(toggle).not.toBeChecked();fireEvent.click(toggle);
    expect(await screen.findByText("from backup")).toBeVisible();expect(screen.getByText(copy.unverifiedSender)).toBeVisible();expect(screen.queryByRole("button",{name:/never-open/})).not.toBeInTheDocument();
    expect(chat.messages).toHaveBeenCalledWith(room.id,true);fireEvent.click(toggle);await waitFor(()=>expect(screen.queryByText("from backup")).not.toBeInTheDocument());
  });
  it("activates only a unanimous mapped generation and opens only the bound room",async()=>{
    const c=secureContinuationCopy("en"),conversationId="canonical";
    const pending:SecureConversationStatus={conversationId,epoch:3,state:"pending",plaintextClosed:false,memberCount:2,consentCount:1,consented:true,roomId:null,generationRef:null};
    const active:SecureConversationStatus={...pending,state:"active",plaintextClosed:true,consentCount:2,roomId:room.id,generationRef:"fixture"};
    mappedSnapshot=pending;chat.refreshMappedConversation.mockResolvedValue(pending);
    chat.rooms.mockReturnValue([{...room,id:"!unrelated",name:"Unrelated"},room]);
    mount("first",true,conversationId);fireEvent.click(screen.getByRole("button",{name:copy.signIn}));
    await screen.findByText(c.title);
    expect(options).toMatchObject({bound:true,mappedConversationId:conversationId});
    expect(screen.queryByRole("button",{name:c.activate})).not.toBeInTheDocument();
    expect(screen.queryByText("Unrelated")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(copy.handles)).not.toBeInTheDocument();
    mappedSnapshot={...pending,consentCount:2};chat.refreshMappedConversation.mockResolvedValue(mappedSnapshot);
    act(()=>options.onChange?.());
    const activate=await screen.findByRole("button",{name:c.activate});
    chat.activateMappedConversation.mockImplementationOnce(async()=>{mappedSnapshot=active;chat.refreshMappedConversation.mockResolvedValue(active);});
    fireEvent.click(activate);await screen.findByText("Private text");
    expect(chat.activateMappedConversation).toHaveBeenCalledExactlyOnceWith(3);
    expect(chat.messages).toHaveBeenCalledWith(room.id,false);
    expect(screen.queryByText("Unrelated")).not.toBeInTheDocument();
    mappedSnapshot={...active,state:"invalidated",epoch:4,roomId:null,generationRef:null};chat.refreshMappedConversation.mockResolvedValue(mappedSnapshot);
    chat.rooms.mockReturnValue([]);
    act(()=>options.onChange?.());
    await screen.findByText(c.invalidated);
    expect(screen.queryByText("Private text")).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:copy.send})).not.toBeInTheDocument();
  });
  it("requires a typed restart after ambiguous delivery, with no automatic resend",async()=>{
    const c=secureContinuationCopy("en"),conversationId="canonical";
    const paused:SecureConversationStatus={conversationId,epoch:2,state:"paused",plaintextClosed:true,memberCount:2,consentCount:2,consented:true,roomId:null,generationRef:null};
    mappedSnapshot=paused;chat.refreshMappedConversation.mockResolvedValue(paused);
    mount("first",true,conversationId);fireEvent.click(screen.getByRole("button",{name:copy.signIn}));
    expect(await screen.findByText(c.paused)).toBeVisible();
    const restart=screen.getByRole("button",{name:c.restart});
    expect(restart).toBeDisabled();expect(screen.queryByRole("button",{name:copy.send})).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Type to confirm/),{target:{value:"RESTART"}});
    expect(restart).toBeEnabled();
    chat.restartMappedConversation.mockImplementationOnce(async()=>{mappedSnapshot={...paused,epoch:3,state:"invalidated",consentCount:0,consented:false};chat.refreshMappedConversation.mockResolvedValue(mappedSnapshot)});
    fireEvent.click(restart);
    await screen.findByText(c.invalidated);
    expect(chat.restartMappedConversation).toHaveBeenCalledExactlyOnceWith(2,true);
    expect(chat.sendText).not.toHaveBeenCalled();
    expect(chat.sendAttachment).not.toHaveBeenCalled();
  });
  it("keeps all privacy boundaries and confirmation actions translated for every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const labels=secureInboxCopy(language); expect(Object.keys(labels)).toEqual(Object.keys(secureInboxCopy("en")));
      expect(Object.values(labels).every(value=>value.trim().length>0)).toBe(true);
      if(language!=="en") expect(labels.compare).not.toBe(copy.compare);
    }
  });
});
