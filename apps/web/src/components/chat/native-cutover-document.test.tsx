import {act,render,screen} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {NativeCutoverGate} from "./native-cutover-gate";
const fixture=vi.hoisted(()=>{
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_PILOT","true");
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT","true");
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_GROUP_PILOT","true");
  return {scoped:false,preview:false,production:false,allowed:false,enabled:true,probe:vi.fn(),mount:vi.fn()};
});
vi.mock("@/lib/e2ee/document-boundary",()=>({secureDocumentLoaded:()=>fixture.scoped,secureDocumentPath:()=>fixture.scoped}));
vi.mock("@/lib/e2ee/native-dm-config",()=>({
  nativeGroupEnabled:()=>fixture.enabled,nativeGroupCutoverEnabled:()=>fixture.enabled,get nativeProductionBuild(){return fixture.production;},nativeProductionDmEnabled:()=>false,
  get nativeHostedBuild(){return fixture.preview;},nativeHostedDocumentAllowed:()=>fixture.allowed,
}));
vi.mock("@/lib/e2ee/pilot-config",()=>({pilotRuntimeAvailable:fixture.probe}));
vi.mock("./native-group-panel",()=>({NativeGroupPanel:()=>{fixture.mount();return <p>Verified panel fixture</p>;}}));
vi.mock("./native-worker-retirement",()=>({NativeWorkerRetirement:()=> <p>Worker retirement fixture</p>}));
let worker: EventTarget & {controller:null};
let prior:PropertyDescriptor|undefined;
beforeEach(()=>{
  vi.clearAllMocks();fixture.scoped=false;fixture.preview=false;fixture.production=false;fixture.allowed=false;fixture.enabled=true;fixture.probe.mockResolvedValue(false);
  worker=Object.assign(new EventTarget(),{controller:null});prior=Object.getOwnPropertyDescriptor(navigator,"serviceWorker");
  Object.defineProperty(navigator,"serviceWorker",{value:worker,configurable:true});
});
afterEach(()=>{if(prior)Object.defineProperty(navigator,"serviceWorker",prior);else Reflect.deleteProperty(navigator,"serviceWorker");});
const mount=()=>render(<NativeCutoverGate ownerId="member" conversationId="private_1" closedNative requiredPending/>);
describe("scoped native group document admission",()=>{
  it("offers explicit hard navigation from ordinary restricted CSP rather than mounting crypto",async()=>{
    mount();const link=await screen.findByRole("link",{name:"Open secure conversation"});
    expect(link).toHaveAttribute("href","/secure-messages?conversation=private_1&native=true&thread=true");
    expect(fixture.mount).not.toHaveBeenCalled();expect(screen.queryByText("Worker retirement fixture")).toBeNull();
  });
  it("does not offer or probe encryption when the build is OFF",()=>{
    fixture.enabled=false;mount();expect(screen.queryByRole("link",{name:"Open secure conversation"})).toBeNull();expect(fixture.probe).not.toHaveBeenCalled();expect(fixture.mount).not.toHaveBeenCalled();
  });
  it("never admits cutover UI for the limited production pilot even with a closed thread marker",()=>{
    fixture.production=true;fixture.scoped=true;fixture.preview=true;fixture.allowed=true;
    fixture.probe.mockResolvedValue(true);mount();
    expect(fixture.probe).not.toHaveBeenCalled();expect(fixture.mount).not.toHaveBeenCalled();
    expect(screen.queryByText("Worker retirement fixture")).toBeNull();
  });
  it("requires fresh hosted document evidence before probing or mounting crypto",async()=>{
    fixture.scoped=true;fixture.preview=true;fixture.probe.mockResolvedValue(true);mount();
    expect(await screen.findByText("Worker retirement fixture")).toBeVisible();expect(fixture.mount).not.toHaveBeenCalled();expect(fixture.probe).not.toHaveBeenCalled();expect(screen.queryByRole("link",{name:"Open secure conversation"})).toBeNull();
  });
  it("mounts the verified group only after local scoped document and runtime checks succeed",async()=>{
    fixture.scoped=true;fixture.preview=true;fixture.allowed=true;fixture.probe.mockResolvedValue(true);mount();
    expect(await screen.findByText("Verified panel fixture")).toBeVisible();expect(screen.queryByText("Worker retirement fixture")).toBeNull();
  });
  it("does not let a late successful probe recover after any controller change",async()=>{
    fixture.scoped=true;let complete!:(ok:boolean)=>void;const probing=new Promise<boolean>(resolve=>{complete=resolve;});fixture.probe.mockReturnValue(probing);mount();
    act(()=>worker.dispatchEvent(new Event("controllerchange")));await act(async()=>{complete(true);await probing;});
    expect(await screen.findByText("Worker retirement fixture")).toBeVisible();expect(fixture.mount).not.toHaveBeenCalled();
  });
});
