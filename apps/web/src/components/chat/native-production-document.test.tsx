import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { render,screen,waitFor } from "@testing-library/react";
import { beforeEach,describe,expect,it,vi } from "vitest";
import { NativeProductionDocument } from "./native-production-document";
const admission=vi.hoisted(()=>vi.fn());
const env=vi.hoisted(()=>({enabled:true,scoped:true}));
vi.mock("@/lib/e2ee/native-production-admission",()=>({readProductionAdmission:admission}));
vi.mock("@/lib/e2ee/native-dm-config",()=>({nativeProductionDmEnabled:()=>env.enabled}));
vi.mock("@/lib/e2ee/document-boundary",()=>({secureDocumentLoaded:()=>env.scoped,secureDocumentPath:()=>env.scoped}));
vi.mock("./native-browser-preparation",()=>({NativeBrowserPreparation:({children}:{children:React.ReactNode})=><div data-testid="browser-preparation">{children}</div>}));
vi.mock("@/lib/i18n",()=>({useI18n:()=>({language:"en",t:(key:string)=>key})}));
const base={eligible:true,mode:"ready",accountApproved:true,ownApproved:true,peerApproved:true,acceptingNew:true};
function mount(conversationId?:string){
  const cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
  return render(<QueryClientProvider client={cache}><NativeProductionDocument ownerId="member" conversationId={conversationId}><p>Candidate panel</p></NativeProductionDocument></QueryClientProvider>);
}
beforeEach(()=>{vi.clearAllMocks();env.enabled=true;env.scoped=true;});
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
