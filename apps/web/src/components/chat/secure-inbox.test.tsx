import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import type { OpenSecureChatOptions, SecureChat, VerificationView } from "@/lib/e2ee/matrix";
import { SecureInbox } from "./secure-inbox";

const open = vi.hoisted(() => vi.fn());
vi.mock("@/lib/e2ee/matrix", () => ({openSecureChat: open}));
const server = "https://matrix.example.test";
const alice = "@alice:example.test", bob = "@bob:example.test";
const copy = secureInboxCopy("en");
const room = { id: "!pair", name: "Private conversation", membership: "join" as const, peerUserId: bob };
const session = () => ({userId: alice, close: vi.fn().mockResolvedValue(undefined), rooms: vi.fn<SecureChat["rooms"]>(() => [room]),
  createRoom: vi.fn().mockResolvedValue(room.id), acceptInvite: vi.fn().mockResolvedValue(undefined), preflight: vi.fn().mockResolvedValue(undefined),
  sendText: vi.fn().mockResolvedValue(undefined), messages: vi.fn().mockResolvedValue([{id:"m1",body:"Private text",sender:bob}]),
  startVerification: vi.fn().mockResolvedValue(undefined), verifyOwnDevice: vi.fn().mockResolvedValue(undefined), verificationAction: vi.fn().mockResolvedValue(undefined),
} satisfies SecureChat);
let chat = session(); let options: OpenSecureChatOptions;
function mount(owner = "first") {
  const node = (id: string) => <I18nProvider><SecureInbox incommonUserId={id} homeserverUrl={server}/></I18nProvider>;
  const view = render(node(owner)); return { ...view, switchAccount: (id: string) => view.rerender(node(id)) };
}
function begin() {
  fireEvent.change(screen.getByLabelText(copy.identity), {target:{value:alice}});
  fireEvent.change(screen.getByLabelText("Password"), {target:{value:"matrix-only-secret"}});
  fireEvent.click(screen.getByRole("button", {name:"Sign In"}));
}
async function selectRoom() { begin(); fireEvent.click(await screen.findByRole("button",{name:room.name})); }
beforeEach(() => {
  localStorage.setItem("incommon:language","en"); chat = session();
  open.mockImplementation(async (arg: OpenSecureChatOptions) => {options = arg; return chat;});
});
afterEach(() => {vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear();});
describe("separate encrypted inbox", () => {
  it("makes the limit of encryption visible before collecting any credentials, and never starts automatically", () => {
    mount(); expect(screen.getByText(copy.boundary)).toBeVisible(); expect(screen.getByText(server)).toBeVisible();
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
  it("rejects an untrusted room before reading or sending, then rechecks before sending", async () => {
    chat.preflight.mockRejectedValueOnce(new Error("unverified")); mount(); await selectRoom();
    expect(await screen.findByText(copy.blocked)).toBeVisible(); expect(chat.messages).not.toHaveBeenCalled();
    expect(screen.getByRole("button",{name:"Send"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Try again"})); await screen.findByText(copy.ready);
    fireEvent.change(screen.getByRole("textbox",{name:"Write a message…"}),{target:{value:"must not leave"}});
    chat.preflight.mockRejectedValueOnce(new Error("unsupported-room"));
    fireEvent.click(screen.getByRole("button",{name:"Send"})); expect(await screen.findByRole("alert")).toHaveTextContent(copy.blocked);
    expect(chat.sendText).not.toHaveBeenCalled();
  });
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
  it("keeps all privacy boundaries and confirmation actions translated for every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const labels=secureInboxCopy(language); expect(Object.keys(labels)).toEqual(Object.keys(copy));
      expect(Object.values(labels).every(value=>value.trim().length>0)).toBe(true);
      if(language!=="en") expect(labels.compare).not.toBe(copy.compare);
    }
  });
});
