import { AdmissionWait } from "@/lib/e2ee/native-admission-cooldown";
import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { act,render,screen,waitFor } from "@testing-library/react";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { NativeProductionDocument } from "./native-production-document";
const group = vi.hoisted(()=>({enabled:false,status:vi.fn(),device:vi.fn()}));
vi.mock("@/lib/e2ee/native-production-group-admission",()=>({productionGroupEnabled:()=>group.enabled, readGroupAdmission:group.status, checkGroupDeviceAdmission:group.device}));
const admission=vi.hoisted(()=>vi.fn());
const env=vi.hoisted(()=>({enabled:true,scoped:true}));
vi.mock("@/lib/e2ee/native-production-admission",()=>({readProductionAdmission:admission}));
vi.mock("@/lib/e2ee/native-dm-config",()=>({nativeProductionDmEnabled:()=>env.enabled,nativeDevicePath:"/settings/encryption"}));
vi.mock("@/lib/e2ee/document-boundary",()=>({secureDocumentLoaded:()=>env.scoped,secureDocumentPath:()=>env.scoped}));
vi.mock("./native-browser-preparation",()=>({NativeBrowserPreparation:({children}:{children:React.ReactNode})=><div data-testid="browser-preparation">{children}</div>}));
vi.mock("@/lib/i18n",()=>({useI18n:()=>({language:"en",t:(key:string)=>key})}));
const base={eligible:true,mode:"ready",accountApproved:true,ownApproved:true,peerApproved:true,acceptingNew:true};
function mount(conversationId?:string, accountSetup?:React.ReactNode){
  const cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
  return render(<QueryClientProvider client={cache}><NativeProductionDocument ownerId="member" conversationId={conversationId} accountSetup={accountSetup}><p>Candidate panel</p></NativeProductionDocument></QueryClientProvider>);
}
beforeEach(()=>{vi.clearAllMocks();group.enabled=false;env.enabled=true;env.scoped=true;});
describe("ordinary-DM secure route admission before browser preparation",()=>{
  it("does not show preparation or crypto when ordinary or flags OFF",()=>{
    env.scoped=false;let r=mount("dm");expect(screen.queryByTestId("browser-preparation")).toBeNull();r.unmount();
    env.scoped=true;env.enabled=false;mount("dm");expect(screen.queryByTestId("browser-preparation")).toBeNull();expect(admission).not.toHaveBeenCalled();
  });
  it("admits ready and approved DM and existing converted DM even after account withdrawal",async()=>{
    admission.mockResolvedValue(base);let r=mount("dm");expect(await screen.findByText("Candidate panel")).toBeVisible();r.unmount();
    admission.mockResolvedValue({...base,mode:"active",accountApproved:false,acceptingNew:false,ownApproved:false});mount("dm");
    expect(await screen.findByText("Candidate panel")).toBeVisible();
  });
  it("admits key management after withdrawal when authoritative account device mode remains ready",async()=>{
    admission.mockResolvedValue({...base,mode:"ready",accountApproved:false,acceptingNew:false});mount();
    expect(await screen.findByText("Candidate panel")).toBeVisible();
  });
  it.each([{...base,mode:"off",eligible:false},{...base,mode:"opt-in",ownApproved:false},{...base,mode:"ready",accountApproved:false}])("denies unapproved room %j",async status=>{
    admission.mockResolvedValue(status);mount("dm");await waitFor(()=>expect(screen.getByRole("alert")).toBeVisible());
    expect(screen.queryByTestId("browser-preparation")).toBeNull();expect(screen.queryByText("Candidate panel")).toBeNull();
  });
  it("no admission when status lookup fails; no plaintext fallback",async()=>{
    admission.mockRejectedValue(new Error("unavailable"));mount("dm");await waitFor(()=>expect(screen.getByRole("alert")).toBeVisible());
    expect(screen.queryByTestId("browser-preparation")).toBeNull();
  });
});

it("only mounts group crypto for an independently approved current group roster",async()=>{
 group.enabled=true;admission.mockResolvedValue({...base,eligible:false,mode:"off"});
 group.status.mockResolvedValue({eligible:true,ownApproved:true,peerApproved:false,converted:true,mode:"opt-in",memberIds:["member","peer"],rosterVersion:2});
 let view=mount("group");await screen.findByRole("alert");expect(screen.queryByTestId("browser-preparation")).toBeNull();view.unmount();
 group.status.mockResolvedValue({eligible:true,ownApproved:true,peerApproved:true,mode:"ready",memberIds:["member","peer"],rosterVersion:2});
 mount("group");expect(await screen.findByTestId("browser-preparation")).toBeVisible();
});
it("provides group-only owners device setup only from a separate server authorization",async()=>{
 group.enabled=true;admission.mockResolvedValue({...base,eligible:false,mode:"off"});group.device.mockResolvedValue(false);
 let view=mount();await screen.findByRole("alert");view.unmount();
 group.device.mockResolvedValue(true);mount();expect(await screen.findByTestId("browser-preparation")).toBeVisible();
 expect(group.status).not.toHaveBeenCalled();
});

it("a first-time device deep link explains the account step without enrolling or preparing", async () => {
  admission.mockResolvedValue({...base, mode:"opt-in", accountApproved:false});
  group.enabled=true;group.device.mockResolvedValue(false);
  mount();
  expect(await screen.findByText(/Start in your account settings/)).toBeVisible();
  expect(screen.getByRole("link",{name:"nav.settings"})).toHaveAttribute("href","/settings/encryption");
  expect(screen.queryByTestId("browser-preparation")).toBeNull();
});

it("no false setup prompt when new enrollment is stopped; a failed check can be retried", async () => {
  admission.mockRejectedValueOnce(Error("offline")).mockResolvedValue({...base,mode:"off",acceptingNew:false,accountApproved:false});
  mount();
  const retry=await screen.findByRole("button",{name:"common.tryAgain"});
  retry.click();
  await waitFor(()=>expect(admission).toHaveBeenCalledTimes(2));
  await waitFor(()=>expect(screen.queryByRole("button",{name:"common.tryAgain"})).toBeNull());
  expect(screen.queryByText(/Start in your account settings/)).toBeNull();
  expect(screen.queryByTestId("browser-preparation")).toBeNull();
});

function connectivity(online:boolean) {
  Object.defineProperty(navigator, "onLine", {configurable:true,value:online});
  window.dispatchEvent(new Event(online ? "online" : "offline"));
}
const priorOnline=Object.getOwnPropertyDescriptor(navigator,"onLine");
afterEach(()=>{
  if(priorOnline)Object.defineProperty(navigator,"onLine",priorOnline);else Reflect.deleteProperty(navigator,"onLine");
  window.dispatchEvent(new Event("online"));
});
it("opens offline without a false spinner or access; reconnect checks this conversation before mounting",async()=>{
  connectivity(false);admission.mockResolvedValue(base);mount("offline-room");
  expect(screen.getByRole("status")).toHaveTextContent("You're offline");
  expect(screen.queryByText("common.loading")).toBeNull();expect(admission).not.toHaveBeenCalled();
  expect(screen.queryByTestId("browser-preparation")).toBeNull();
  await act(async()=>connectivity(true));
  expect(await screen.findByTestId("browser-preparation")).toBeVisible();
  expect(admission).toHaveBeenCalledTimes(1);
  expect(admission).toHaveBeenCalledWith("member","offline-room",expect.any(AbortSignal));
});
it("a connection change keeps an admitted editor mounted but a fresh server denial closes it",async()=>{
  admission.mockResolvedValueOnce(base).mockResolvedValue({...base,eligible:false,mode:"off"});
  mount("room");const mounted=await screen.findByTestId("browser-preparation");
  await act(async()=>connectivity(false));expect(screen.getByTestId("browser-preparation")).toBe(mounted);
  await act(async()=>connectivity(true));await screen.findByRole("alert");
  expect(screen.queryByTestId("browser-preparation")).toBeNull();
});
it("does not enter from a previously cached allow or a response from the prior room",async()=>{
  const cache=new QueryClient({defaultOptions:{queries:{retry:false}}});const renderGate=(room:string)=>
    <QueryClientProvider client={cache}><NativeProductionDocument ownerId="member" conversationId={room}><p>Candidate panel</p></NativeProductionDocument></QueryClientProvider>;
  cache.setQueryData(["native-production-document-admission","member","a"],{admitted:true,version:"dm"});
  let finish!:(value:typeof base)=>void;
  admission.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve})).mockResolvedValue({...base,eligible:false,mode:"off"});
  const view=render(renderGate("a"));await waitFor(()=>expect(admission).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId("browser-preparation")).toBeNull();
  view.rerender(renderGate("b"));await screen.findByRole("alert");
  await act(async()=>finish(base));expect(screen.queryByTestId("browser-preparation")).toBeNull();
});

it("shows a timed read-only pause instead of a retry loop or crypto controls", async () => {
  const waitUntil = Date.now()+60_000;
  admission.mockRejectedValue(new AdmissionWait("dm",waitUntil));
  mount("dm");
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again after");
  expect(screen.getByRole("button",{name:"common.tryAgain"})).toBeDisabled();
  expect(screen.queryByTestId("browser-preparation")).toBeNull();
  expect(admission).toHaveBeenCalledOnce();
});

it("shows inline explicit account consent before setup, without mounting key controls",async()=>{
 admission.mockResolvedValue({...base,mode:"opt-in",accountApproved:false,acceptingNew:true});
 mount(undefined,<p>Explicit account consent form</p>);
 expect(await screen.findByText("Explicit account consent form")).toBeVisible();
 expect(screen.queryByTestId("browser-preparation")).toBeNull();
 expect(screen.queryByText("Candidate panel")).toBeNull();
});
it("permits a manual read after a redacted Settings denial, with no consent or key controls before acceptance",async()=>{
 admission.mockResolvedValueOnce({...base,mode:"off",eligible:false,accountApproved:false}).mockResolvedValue(base);
 mount(undefined,<p>Explicit account consent form</p>);
 expect(await screen.findByRole("alert")).toBeVisible();
 expect(screen.queryByText("Explicit account consent form")).toBeNull();
 expect(screen.queryByText("Candidate panel")).toBeNull();
 await act(async()=>screen.getByRole("button",{name:"common.tryAgain"}).click());
 expect(await screen.findByText("Candidate panel")).toBeVisible();
 expect(admission).toHaveBeenCalledTimes(2);
});
