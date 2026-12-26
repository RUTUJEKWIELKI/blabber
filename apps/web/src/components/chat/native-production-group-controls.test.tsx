import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act,fireEvent,render,screen,waitFor } from "@testing-library/react";
import { beforeEach,expect,it,vi } from "vitest";
import { setCachedViewer } from "@/lib/viewer-cache";
import type { ProductionGroupAdmission } from "@/lib/e2ee/native-production-group-admission";
import { NativeProductionGroupControls, NativeProductionFilePreference } from "./native-production-group-controls";
const mocks=vi.hoisted(()=>({get:vi.fn(),write:vi.fn(),file:vi.fn(),step:vi.fn()}));
vi.mock("@/lib/e2ee/native-production-group-admission",async original=>({
  ...await original<typeof import("@/lib/e2ee/native-production-group-admission")>(),readGroupAdmission:mocks.get,writeGroupConsent:mocks.write,filePreference:mocks.file,
}));
vi.mock("@/lib/step-up",()=>({requestStepUp:mocks.step}));
const owner="member-a",room="group-1";
const initial:ProductionGroupAdmission={eligible:true,mode:"opt-in",acceptingNew:true,converted:false,ownApproved:false,accountApproved:false,
 peerApproved:false,rosterVersion:1,memberIds:[owner,"member-b","member-c"]};
const people=[{id:owner,name:"Alice",username:"alice"},{id:"member-b",name:"Ben",username:"ben"}];
let cache:QueryClient;
const legacy=vi.fn();
function mount(group=true,required=false){
  return render(<QueryClientProvider client={cache}>{group
    ? <NativeProductionGroupControls required={required} ownerId={owner} conversationId={room} participants={people} onLegacyWriterChange={legacy}/>
    : <NativeProductionFilePreference ownerId={owner}/>}</QueryClientProvider>);
}
beforeEach(()=>{vi.resetAllMocks();cache=new QueryClient({defaultOptions:{queries:{retry:false}}});setCachedViewer(cache,owner);mocks.get.mockResolvedValue(initial);});
it("requires an explicit review of the exact current audience, never inherits private-DM permission",async()=>{
 mocks.write.mockResolvedValue({...initial,ownApproved:true}); mount();
 const review=await screen.findByRole("button",{name:"Review members"});
 expect(screen.queryByText("Approve these members")).toBeNull();expect(mocks.write).not.toHaveBeenCalled();
 fireEvent.click(review);expect(screen.getByText("Alice")).toBeVisible();expect(screen.getByText("member-c")).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"Approve these members"}));
 await waitFor(()=>expect(mocks.write).toHaveBeenCalledWith(owner,room,initial,"approve",expect.any(AbortSignal)));
});
it("an audience update invalidates an open confirmation even for leave/rejoin of the same members",async()=>{
 mount();fireEvent.click(await screen.findByRole("button",{name:"Review members"}));
 const key=["native-production-group-admission",owner,room];const changed={...initial,rosterVersion:2};
 mocks.get.mockResolvedValue(changed);act(()=>cache.setQueryData(key,changed));
 await waitFor(()=>expect(screen.queryByRole("button",{name:"Approve these members"})).toBeNull());
 expect(mocks.write).not.toHaveBeenCalled();
});
it("a converted group with a changed roster stays locked; no stale secure setup or ordinary writer",async()=>{
 mocks.get.mockResolvedValue({...initial,converted:true,rosterVersion:3});mount();
 expect(await screen.findByText(/Sending is paused/)).toBeVisible();
 expect(legacy).not.toHaveBeenCalledWith(true);expect(screen.queryByRole("link",{name:"Continue secure setup"})).toBeNull();
});
it("failed reads and session changes do not restore the ordinary writer",async()=>{
 mocks.get.mockRejectedValue(Error());mount();await screen.findByRole("alert");
 expect(legacy).not.toHaveBeenCalledWith(true);act(()=>setCachedViewer(cache,"other"));
 await waitFor(()=>expect(screen.queryByRole("alert")).toBeNull());
});
it("offers key setup for an explicitly consenting group member without requiring the DM default",async()=>{
 mocks.get.mockResolvedValue({...initial,ownApproved:true,accountApproved:true});mount();
 expect(await screen.findByRole("link",{name:"Manage my key"})).toHaveAttribute("href","/secure-messages?native=true&devices=true");
 expect(screen.getByText(/Waiting for the other members/)).toBeVisible();expect(legacy).not.toHaveBeenCalledWith(true);
});
it("file permission is separate, one explicitly requested change at a time",async()=>{
 let enabled=false;mocks.file.mockImplementation(async (_u,_s,decision)=>{if(decision)enabled=decision==="approve";return enabled;});mount(false);
 const allow=await screen.findByRole("button",{name:"Allow encrypted files"});
 expect(mocks.file.mock.calls.some(args=>args[2])).toBe(false);
 fireEvent.click(allow);expect(await screen.findByRole("button",{name:"Disable encrypted files"})).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"Disable encrypted files"}));await screen.findByRole("button",{name:"Allow encrypted files"});
 expect(mocks.file.mock.calls.filter(args=>args[2]).map(args=>args[2])).toEqual(["approve","withdraw"]);
});

it("never enables the ordinary writer when required, even before anyone has approved the listed roster",async()=>{
 mount(true,true);
 expect(await screen.findByText(/Ordinary messages are disabled/)).toBeVisible();
 expect(legacy).not.toHaveBeenCalledWith(true);
 expect(mocks.write).not.toHaveBeenCalled();
});
it("keeps a visible explanation without an ordinary writer when a required group is unsupported",async()=>{
 mocks.get.mockResolvedValue({...initial,eligible:false,acceptingNew:false,mode:"off"});
 mount(true,true);
 expect(await screen.findByText(/Sending remains locked/)).toBeVisible();
 expect(legacy).not.toHaveBeenCalledWith(true);
 expect(screen.queryByRole("button",{name:"Review members"})).toBeNull();
});
