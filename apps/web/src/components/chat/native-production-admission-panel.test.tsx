import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { act,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { I18nProvider,SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { nativeProductionAdmissionCopy } from "@/lib/i18n/native-production-admission";
import { setCachedViewer } from "@/lib/viewer-cache";
import { NativeProductionAdmissionPanel } from "./native-production-admission-panel";
const fixture=vi.hoisted(()=>({read:vi.fn(),write:vi.fn(),step:vi.fn()}));
vi.mock("@/lib/e2ee/native-production-admission",()=>({readProductionAdmission:fixture.read,writeProductionConsent:fixture.write,ProductionAdmissionError:class extends Error{constructor(readonly code:string){super(code);}}}));
vi.mock("@/lib/step-up",()=>({requestStepUp:fixture.step}));
const status={eligible:true,mode:"opt-in",accountApproved:false,ownApproved:false,peerApproved:false,acceptingNew:true};
function mount(viewer="owner-a"){
 const cache=new QueryClient();setCachedViewer(cache,viewer);
 render(<QueryClientProvider client={cache}><I18nProvider><NativeProductionAdmissionPanel ownerId="owner-a" conversationId="room-a"/></I18nProvider></QueryClientProvider>);return cache;
}
beforeEach(()=>{localStorage.setItem("incommon:language","en");fixture.read.mockReset().mockResolvedValue(status);fixture.write.mockReset();fixture.step.mockReset();});
afterEach(()=>localStorage.clear());
describe("production enrollment disclosure and two-stage consent",()=>{
 it("requires explicit separate account and conversation approval",async()=>{
   fixture.read.mockResolvedValueOnce(status).mockResolvedValue({...status,accountApproved:true});
   fixture.write.mockResolvedValueOnce({...status,accountApproved:true}).mockResolvedValueOnce({...status,accountApproved:true,ownApproved:true});
   const user=userEvent.setup();mount();await user.click(screen.getByText("End-to-end encryption pilot"));
   await screen.findByText(/Past messages remain readable by the server/);
   expect(screen.getByRole("button",{name:"Join the pilot"})).toBeDisabled();
   expect(fixture.write).not.toHaveBeenCalled();
   await user.click(screen.getByRole("checkbox"));await user.click(screen.getByRole("button",{name:"Join the pilot"}));
   await waitFor(()=>expect(fixture.write).toHaveBeenCalledWith("owner-a",undefined,"approve",expect.any(AbortSignal)));
   expect(await screen.findByRole("button",{name:"Opt in to this conversation"})).toBeDisabled();
   await user.click(screen.getByRole("checkbox"));await user.click(screen.getByRole("button",{name:"Opt in to this conversation"}));
   await waitFor(()=>expect(fixture.write).toHaveBeenCalledWith("owner-a","room-a","approve",expect.any(AbortSignal)));
   expect(await screen.findByText("Waiting for the other person to opt in.")).toBeVisible();
   expect(screen.queryByRole("link",{name:"Continue secure setup"})).not.toBeInTheDocument();
   expect(screen.getByRole("link",{name:"Set up this device"})).toHaveAttribute("href","/secure-messages?native=true&devices=true");
   expect(screen.getByText(/once you both verify your devices and finish setup/i)).toBeVisible();
   expect(fixture.write).toHaveBeenCalledTimes(2);

 });
 it("shows a real canonical setup link only when both opt in",async()=>{
   fixture.read.mockResolvedValue({...status,accountApproved:true,ownApproved:true,peerApproved:true,mode:"ready"});
   const user=userEvent.setup();mount();await user.click(screen.getByText("End-to-end encryption pilot"));
   expect(await screen.findByRole("link",{name:"Continue secure setup"})).toHaveAttribute("href","/secure-messages?conversation=room-a&native=true&thread=true");
   expect(fixture.write).not.toHaveBeenCalled();
 });
 it("withdraws a pending room rather than account-level consent",async()=>{
   fixture.read.mockResolvedValue({...status,accountApproved:false,ownApproved:true});
   fixture.write.mockResolvedValue({...status,eligible:false,mode:"off",acceptingNew:false});
   const user=userEvent.setup();mount();await user.click(screen.getByText("End-to-end encryption pilot"));
   await user.click(await screen.findByRole("button",{name:"Withdraw opt-in"}));
   expect(await screen.findByText(/permanently excludes this conversation/)).toBeVisible();
   expect(fixture.write).not.toHaveBeenCalled();
   await user.click(screen.getByRole("button",{name:"Withdraw opt-in"}));
   await waitFor(()=>expect(fixture.write).toHaveBeenCalledWith("owner-a","room-a","withdraw",expect.any(AbortSignal)));
 });
 it("cannot consent while enrollment is paused",async()=>{
   fixture.read.mockResolvedValue({...status,acceptingNew:false});
   const user=userEvent.setup();mount();await user.click(screen.getByText("End-to-end encryption pilot"));
   expect(await screen.findByText("New pilot enrollment is paused.")).toBeVisible();
   expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
 });
 it("keeps a denied pilot visible without exposing peer settings or enabling consent",async()=>{
   fixture.read.mockResolvedValueOnce({...status,eligible:false,mode:"off",acceptingNew:false}).mockResolvedValueOnce(status);
   const user=userEvent.setup();mount();
   expect(await screen.findByText("Pilot unavailable here. Check account eligibility and whether both people allow direct messages.")).toHaveAttribute("role","status");
   expect(screen.getByText("End-to-end encryption pilot")).toBeVisible();
   await user.click(screen.getByText("End-to-end encryption pilot"));
   expect(screen.queryByText("New pilot enrollment is paused.")).not.toBeInTheDocument();
   expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
   expect(screen.queryByRole("link",{name:"Continue secure setup"})).not.toBeInTheDocument();
   expect(fixture.write).not.toHaveBeenCalled();
   await user.click(screen.getByRole("button",{name:"Try again"}));
   expect(await screen.findByRole("button",{name:"Join the pilot"})).toBeDisabled();
   expect(screen.queryByText(/Pilot unavailable here/)).not.toBeInTheDocument();
   expect(fixture.write).not.toHaveBeenCalled();
 });
 it("updates a waiting room when its peer opts in later without sending consent",async()=>{
   fixture.read.mockResolvedValueOnce({...status,accountApproved:true,ownApproved:true}).mockResolvedValue({...status,accountApproved:true,ownApproved:true,peerApproved:true,mode:"ready"});
   const oldVisibility=Object.getOwnPropertyDescriptor(document,"visibilityState");
   Object.defineProperty(document,"visibilityState",{configurable:true,value:"visible"});
   try {
     const user=userEvent.setup();mount();await user.click(screen.getByText("End-to-end encryption pilot"));
     expect(await screen.findByText("Waiting for the other person to opt in.")).toBeVisible();
     const now=Date.now();
     const clock=vi.spyOn(Date,"now").mockReturnValue(now+16_000);
     try { await act(async()=>window.dispatchEvent(new Event("focus"))); }
     finally { clock.mockRestore(); }
     expect(await screen.findByRole("link",{name:"Continue secure setup"})).toBeVisible();
     expect(fixture.write).not.toHaveBeenCalled();
   } finally {
     if(oldVisibility)Object.defineProperty(document,"visibilityState",oldVisibility);
     else Reflect.deleteProperty(document,"visibilityState");
   }
 });
 it("removes stale principal on account switch",async()=>{
   const cache=mount();expect(screen.getByText("End-to-end encryption pilot")).toBeVisible();
   act(()=>setCachedViewer(cache,"owner-b"));
   expect(screen.queryByText("End-to-end encryption pilot")).not.toBeInTheDocument();
 });
 it("provides all 26 languages",()=>{
   expect(SUPPORTED_LANGUAGES).toHaveLength(26);
   const english=nativeProductionAdmissionCopy("en");
   for(const language of SUPPORTED_LANGUAGES){const copy=nativeProductionAdmissionCopy(language);expect(Object.keys(copy)).toEqual(Object.keys(english));expect(Object.values(copy).every(Boolean)).toBe(true);if(language!=="en")expect(copy.description).not.toBe(english.description);}
 });
});
