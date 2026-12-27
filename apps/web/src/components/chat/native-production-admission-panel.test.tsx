import { nativeAdmissionWait } from "@/lib/i18n/native-admission-wait";
import type { ReactNode } from "react";
import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { act,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { I18nProvider,SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { nativeProductionAdmissionCopy } from "@/lib/i18n/native-production-admission";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { ProductionAdmissionError } from "@/lib/e2ee/native-production-admission";
import { setCachedViewer } from "@/lib/viewer-cache";
import { NativeProductionAdmissionPanel } from "./native-production-admission-panel";
const api=vi.hoisted(()=>({read:vi.fn(),write:vi.fn(),enable:vi.fn(),prepare:vi.fn(),step:vi.fn()}));
vi.mock("@/lib/e2ee/native-production-admission",()=>({approveProductionDmDefault:api.enable,prepareProductionConversation:api.prepare,readProductionAdmission:api.read,writeProductionConsent:api.write,ProductionAdmissionError:class extends Error{constructor(readonly code:string){super(code);}}}));
vi.mock("@/lib/step-up",()=>({requestStepUp:api.step}));
vi.mock("@tanstack/react-router",()=>({Link:({to,search,hash,children}:{to:string;search:{section:string};hash:string;children:ReactNode})=><a href={to+"?section="+search.section+"#"+hash}>{children}</a>}));
const plain={eligible:true,mode:"opt-in",accountApproved:false,accountWideDm:false,ownApproved:false,peerApproved:false,acceptingNew:true};
const opted={...plain,accountApproved:true,accountWideDm:true};
const ready={...opted,mode:"ready",ownApproved:true,peerApproved:true};
function mount(scope:"account"|"room"="room",writer?: (allow:boolean)=>void,required=false) {
 const cache=new QueryClient();setCachedViewer(cache,"owner-a");
 render(<QueryClientProvider client={cache}><I18nProvider><NativeProductionAdmissionPanel ownerId="owner-a" required={required} conversationId={scope==="room"?"room-a":undefined} onLegacyWriterChange={writer}/></I18nProvider></QueryClientProvider>);return cache;
}
let priorVisibility:PropertyDescriptor|undefined;
beforeEach(()=>{
 localStorage.setItem("incommon:language","en");Object.values(api).forEach(f=>f.mockReset());api.read.mockResolvedValue(plain);
 priorVisibility=Object.getOwnPropertyDescriptor(document,"visibilityState");Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});
});
afterEach(()=>{localStorage.clear();if(priorVisibility)Object.defineProperty(document,"visibilityState",priorVisibility);else Reflect.deleteProperty(document,"visibilityState");});
describe("one account setup and honest DM status",()=>{
 it("takes a legacy user to account settings without a per-room prompt or mutation",async()=>{
   const user=userEvent.setup(),writer=vi.fn();api.read.mockResolvedValue({...plain,accountApproved:true});
   mount("room",writer);
   expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href","/settings?section=account#settings-account-e2ee");
   expect(screen.getByText("Not end-to-end encrypted")).toBeVisible();expect(writer).toHaveBeenLastCalledWith(true);
   expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
   expect(screen.getByText(/Past messages remain readable by the server/)).not.toBeVisible();
   await user.click(screen.getByRole("button",{name:"Encryption details"}));
   expect(screen.getByText(/Past messages remain readable by the server/)).toBeVisible();
   expect(api.enable).not.toHaveBeenCalled();expect(api.write).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();
 });
 it.each([true,false])("required private rooms keep unapproved legacy sending closed even when eligibility = %s",async eligible=>{
   const writer=vi.fn();api.read.mockResolvedValueOnce({...plain,eligible}).mockResolvedValue(plain);mount("room",writer,true);
   expect(await screen.findByText("Sending is locked until this chat is encrypted.")).toBeVisible();
   expect(writer).toHaveBeenLastCalledWith(false);expect(writer).not.toHaveBeenCalledWith(true);
   expect(api.enable).not.toHaveBeenCalled();expect(api.write).not.toHaveBeenCalled();
 });
 it("only grants the default through an explicit informed account setting",async()=>{
   const user=userEvent.setup();api.enable.mockResolvedValue({...opted,mode:"ready"});mount("account");
   const disclosure=await screen.findByText(/blocks new unencrypted messages/i);
   expect(disclosure).toBeVisible();
   expect(disclosure).toHaveTextContent("even if the other person isn’t ready");
   expect(disclosure).toHaveTextContent("encrypted text only");
   expect(disclosure).toHaveTextContent("Old ordinary messages remain readable by the server");
   expect(disclosure).toHaveTextContent("no key backup");
   expect(screen.getByRole("button",{name:"Enable for private chats"})).toHaveAccessibleDescription(disclosure.textContent!);
   expect(api.enable).not.toHaveBeenCalled();
   await user.click(screen.getByRole("button",{name:"Enable for private chats"}));
   expect(api.enable).toHaveBeenCalledWith("owner-a",expect.any(AbortSignal));
   expect(await screen.findByRole("link",{name:"Manage my key"})).toHaveAttribute("href","/secure-messages?native=true&devices=true");
   expect(api.write).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();
 });
 it("explains unresolved legacy work and never retries activation automatically",async()=>{
   const user=userEvent.setup();api.enable.mockRejectedValue(new ProductionAdmissionError("pending_legacy_writes"));mount("account");
   await user.click(await screen.findByRole("button",{name:"Enable for private chats"}));
   expect(await screen.findByRole("alert")).toHaveTextContent("Finish or cancel scheduled messages");
   await user.click(screen.getByRole("button",{name:"Try again"}));
   expect(await screen.findByRole("button",{name:"Enable for private chats"})).toBeVisible();
   expect(api.enable).toHaveBeenCalledOnce();
 });
 it("prepares an eligible DM from an existing account default; ready is not encrypted",async()=>{
   const writer=vi.fn();api.read.mockResolvedValue(opted);api.prepare.mockResolvedValue(ready);mount("room",writer);
   expect(await screen.findByRole("link",{name:"Continue secure setup"})).toHaveAttribute("href","/secure-messages?conversation=room-a&native=true&thread=true");
   expect(screen.getByText("Not end-to-end encrypted")).toBeVisible();
   expect(api.prepare).toHaveBeenCalledWith("owner-a","room-a",expect.any(AbortSignal));
   expect(writer).toHaveBeenLastCalledWith(false);expect(api.write).not.toHaveBeenCalled();expect(api.enable).not.toHaveBeenCalled();
 });
 it("does not reprepare an existing fully approved room",async()=>{
   api.read.mockResolvedValue(ready);mount();expect(await screen.findByRole("link",{name:"Continue secure setup"})).toBeVisible();expect(api.prepare).not.toHaveBeenCalled();
 });
 it("refreshes a waiting room when its peer opts in later without fabricating consent",async()=>{
   const writer=vi.fn();api.read.mockResolvedValueOnce(opted).mockResolvedValue(ready);api.prepare.mockResolvedValue({...opted,ownApproved:true});mount("room",writer);
   expect(await screen.findByText("Waiting for the other person to opt in.")).toBeVisible();
   expect(screen.getByRole("link",{name:"Manage my key"})).toBeVisible();expect(writer).toHaveBeenLastCalledWith(false);
   await act(async()=>window.dispatchEvent(new Event("focus")));
   expect(await screen.findByRole("link",{name:"Continue secure setup"})).toBeVisible();
   expect(api.write).not.toHaveBeenCalled();expect(api.enable).not.toHaveBeenCalled();expect(api.prepare).toHaveBeenCalledOnce();
 });
 it("never prepares or opens setup for denied rooms; denial does not reveal the account policy",async()=>{
   const writer=vi.fn();api.read.mockResolvedValueOnce({...plain,eligible:false,mode:"off",acceptingNew:false}).mockResolvedValueOnce(opted);mount("room",writer);
   expect(await screen.findByText(/Pilot unavailable here/)).toBeVisible();expect(writer).toHaveBeenLastCalledWith(false);
   expect(api.read.mock.calls[1]?.[1]).toBeUndefined();expect(api.prepare).not.toHaveBeenCalled();expect(screen.queryByRole("link")).not.toBeInTheDocument();
 });
 it("keeps ordinary accounts writable when a denied room redacts enrollment",async()=>{
   const writer=vi.fn();api.read.mockResolvedValueOnce({...plain,eligible:false,mode:"off",acceptingNew:false}).mockResolvedValueOnce(plain);
   mount("room",writer);await waitFor(()=>expect(writer).toHaveBeenLastCalledWith(true));expect(api.prepare).not.toHaveBeenCalled();
 });
 it("does not silently retry or expose a plaintext writer after uncertain preparation",async()=>{
   const writer=vi.fn();api.read.mockResolvedValue(opted);api.prepare.mockRejectedValue(new Error("network"));mount("room",writer);
   expect(await screen.findByRole("alert")).toBeVisible();await act(async()=>window.dispatchEvent(new Event("focus")));
   expect(api.prepare).toHaveBeenCalledOnce();expect(writer).not.toHaveBeenCalledWith(true);expect(api.write).not.toHaveBeenCalled();
 });
 it("never prepares or grants the default while enrollment is paused",async()=>{
   api.read.mockResolvedValue({...opted,acceptingNew:false,mode:"off"});mount();
   expect(await screen.findByText("New pilot enrollment is paused.")).toBeVisible();expect(api.prepare).not.toHaveBeenCalled();expect(api.enable).not.toHaveBeenCalled();
 });
 it("requires a second explicit action to withdraw only the selected room",async()=>{
   const user=userEvent.setup();api.read.mockResolvedValue({...plain,ownApproved:true});api.write.mockResolvedValue({...plain,eligible:false});
   mount();await user.click(screen.getByRole("button",{name:"Encryption details"}));
   await user.click(await screen.findByRole("button",{name:"Withdraw opt-in"}));expect(api.write).not.toHaveBeenCalled();
   expect(screen.getByText(/permanently excludes this conversation/)).toBeVisible();await user.click(screen.getByRole("button",{name:"Withdraw opt-in"}));
   expect(api.write).toHaveBeenCalledWith("owner-a","room-a","withdraw",expect.any(AbortSignal));
 });
 it("never exposes previous-owner results after an account switch",async()=>{
   let finish!:(s:typeof opted)=>void;api.read.mockReturnValue(new Promise(r=>finish=r));const writer=vi.fn(),cache=mount("room",writer);
   act(()=>setCachedViewer(cache,"owner-b"));await act(async()=>finish(opted));expect(api.prepare).not.toHaveBeenCalled();
   expect(writer).not.toHaveBeenCalledWith(true);expect(screen.queryByRole("link")).not.toBeInTheDocument();
 });
 it("provides complete localized controls in all 26 languages",()=>{
   expect(SUPPORTED_LANGUAGES).toHaveLength(26);
   for(const language of SUPPORTED_LANGUAGES){const copy=nativeDmAccountCopy(language);expect(Object.keys(copy)).toEqual(Object.keys(nativeDmAccountCopy("en")));expect(Object.values(copy).every(Boolean)).toBe(true);if(language!=="en")expect(copy.scope).not.toBe(nativeDmAccountCopy("en").scope);expect(nativeProductionAdmissionCopy(language).ineligible).toBeTruthy();}
 });
});

const savedOnline=Object.getOwnPropertyDescriptor(navigator,"onLine");
function connectionChange(online:boolean) {
  Object.defineProperty(navigator,"onLine",{configurable:true,value:online});
  window.dispatchEvent(new Event(online?"online":"offline"));
}
afterEach(()=>{
  if(savedOnline)Object.defineProperty(navigator,"onLine",savedOnline);
  else Reflect.deleteProperty(navigator,"onLine");
});
describe("connection recovery never retries a write",()=>{
 it("a cold offline room reads only after reconnect; application of the account preference is explicit",async()=>{
   connectionChange(false);
   const writer=vi.fn();api.read.mockResolvedValue(opted);api.prepare.mockResolvedValue(ready);mount("room",writer,true);
   expect(await screen.findByText(/You're offline/)).toBeVisible();expect(api.read).not.toHaveBeenCalled();
   await act(async()=>connectionChange(true));
   const action=await screen.findByRole("button",{name:"Continue secure setup"});
   expect(api.read).toHaveBeenCalledTimes(1);expect(api.prepare).not.toHaveBeenCalled();
   expect(writer).not.toHaveBeenCalledWith(true);
   await act(async()=>window.dispatchEvent(new Event("focus")));expect(api.prepare).not.toHaveBeenCalled();
   await userEvent.click(action);
   expect(await screen.findByRole("link",{name:"Continue secure setup"})).toBeVisible();
   expect(api.prepare).toHaveBeenCalledOnce();expect(api.write).not.toHaveBeenCalled();
 });
 it("reconciles an ambiguous enrollment response by reading; never enrolls again or clears keys",async()=>{
   let fail!:(e:Error)=>void;
   api.enable.mockImplementationOnce(()=>new Promise((_,reject)=>{fail=reject}));
   api.read.mockResolvedValueOnce(plain).mockResolvedValue({...opted,mode:"ready"});
   mount("account");await userEvent.click(await screen.findByRole("button",{name:"Enable for private chats"}));
   await act(async()=>connectionChange(false));await act(async()=>fail(Error("connection lost")));
   expect(screen.getByText(/You're offline/)).toBeVisible();
   await act(async()=>connectionChange(true));
   expect(await screen.findByRole("link",{name:"Manage my key"})).toBeVisible();
   expect(api.read).toHaveBeenCalledTimes(2);expect(api.enable).toHaveBeenCalledTimes(1);
   expect(api.prepare).not.toHaveBeenCalled();expect(api.write).not.toHaveBeenCalled();
 });
 it("does not recheck in a hidden tab or after the signed-in owner changes",async()=>{
   connectionChange(false);const cache=mount();
   await screen.findByText(/You're offline/);
   Object.defineProperty(document,"visibilityState",{configurable:true,value:"hidden"});
   await act(async()=>connectionChange(true));expect(api.read).not.toHaveBeenCalled();
   await act(async()=>setCachedViewer(cache,"owner-b"));
   Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});
   await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
   expect(api.read).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();
 });
});

it("does not fetch an account fallback for a denied DM when plaintext is already forbidden",async()=>{
  const writer=vi.fn();
  api.read.mockResolvedValue({...plain,eligible:false,mode:"off",acceptingNew:false});
  mount("room",writer,true);
  await waitFor(()=>expect(writer).toHaveBeenLastCalledWith(false));
  expect(api.read).toHaveBeenCalledOnce();
  expect(api.prepare).not.toHaveBeenCalled();
});
it("localizes the cooldown time in every supported language",()=>{
  const at=Date.UTC(2026,10,1,13,22,33);
  for(const language of SUPPORTED_LANGUAGES) {
    const value=nativeAdmissionWait(language,at);
    expect(value).toContain(new Intl.DateTimeFormat(language,{hour:"numeric",minute:"2-digit",second:"2-digit"}).format(at));
    expect(value).not.toContain("{time}");
  }
});
