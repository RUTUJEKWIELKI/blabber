import type {ReactNode} from "react";
import {render, screen} from "@testing-library/react";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {EncryptionSettings} from "@/routes/_auth/settings_.encryption";
import {searchSettings} from "@/lib/settings-directory";

const runtime = vi.hoisted(()=>({ production:true, secure:true }));
vi.mock("@/lib/e2ee/native-dm-config",async original=>({...await original<typeof import("@/lib/e2ee/native-dm-config")>(),nativeDevicePath:"/settings/encryption", nativeProductionDmEnabled:()=>runtime.production}));
vi.mock("@/lib/e2ee/document-boundary",()=>({secureDocumentLoaded:()=>runtime.secure}));
vi.mock("@/lib/i18n",async original=>({...await original<typeof import("@/lib/i18n")>(),useI18n:()=>({language:"en",t:(x:string)=>x})}));
vi.mock("./native-production-document",()=>({ NativeProductionDocument:({children}:{children:ReactNode})=><section aria-label="Admission gate">{children}</section> }));
vi.mock("./native-device-gate",()=>({ NativeDeviceGate:()=> <p>Device controls</p> }));
vi.mock("./native-production-admission-panel",()=>({ NativeProductionAdmissionPanel:()=>null }));
vi.mock("./private-messaging-setup",()=>({ PrivateMessagingSetup:()=>null }));
vi.mock("./native-key-loss-help",()=>({ NativeKeyLossHelp:()=> <details><summary>Lost key help</summary></details> }));

beforeEach(()=>{runtime.production=true;runtime.secure=true;history.replaceState(null,"","/settings/encryption");});
afterEach(()=>history.replaceState(null,"","/"));

describe("protected account encryption settings",()=>{
 it("shows a real Settings section and gates the device form",()=>{
  render(<EncryptionSettings ownerId="owner" validLocation/>);
  expect(screen.getByRole("navigation",{name:"nav.settings"})).toBeVisible();
  expect(screen.getByRole("link",{name:"settings.accountTitle"})).toHaveAttribute("href","/settings?section=account");
  expect(screen.getByRole("heading",{level:1,name:"Your message key"})).toBeVisible();
  expect(screen.getByText("Device controls").closest("section")).toHaveAttribute("aria-label","Admission gate");
 });
 it.each([
   ["ordinary settings","/settings",true,true,true,"owner"],
   ["SPA history alias","/settings/encryption",false,true,true,"owner"],
   ["extra selector","/settings/encryption?native=true",true,true,true,"owner"],
   ["case alias","/Settings/encryption",true,true,true,"owner"],
   ["feature off","/settings/encryption",true,false,true,"owner"],
   ["no viewer","/settings/encryption",true,true,true,undefined],
   ["rejected location","/settings/encryption",true,true,false,"owner"],
 ] as const)("never mounts the key form from %s",(_,path,secure,enabled,valid,ownerId)=>{
  history.replaceState(null,"",path);runtime.secure=secure;runtime.production=enabled;
  render(<EncryptionSettings ownerId={ownerId} validLocation={valid}/>);
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.queryByText("Device controls")).toBeNull();
 });
 it("links settings search directly to the key page without loading key controls",()=>{
  expect(searchSettings("recovery key","en")).toContainEqual(expect.objectContaining({documentHref:"/settings/encryption"}));
  expect(searchSettings("E2EE","pl")).toContainEqual(expect.objectContaining({documentHref:"/settings/encryption"}));
  runtime.production=false;
  expect(searchSettings("recovery key","en").some(item=>item.documentHref)).toBe(false);
 });
});
