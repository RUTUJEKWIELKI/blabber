import type {ReactNode} from "react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {act,render,screen,waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {I18nProvider,localizeMessage,SUPPORTED_LANGUAGES} from "@/lib/i18n";
import {nativeAccountKeyCopy} from "@/lib/i18n/native-account-key";
import {privateSetupCopy} from "@/lib/i18n/private-messaging-setup";
import {setCachedViewer} from "@/lib/viewer-cache";
import {PrivateMessagingSetup} from "./private-messaging-setup";

const api=vi.hoisted(()=>({policy:vi.fn(),read:vi.fn(),enable:vi.fn(),write:vi.fn(),prepare:vi.fn(),mounted:true}));
vi.mock("@/utils/trpc",()=>({trpcClient:{chat:{nativeEncryptionPolicyStatus:{query:api.policy}}}}));
vi.mock("@/lib/e2ee/native-dm-config",async original=>({...await original<typeof import("@/lib/e2ee/native-dm-config")>(),nativeProductionDmEnabled:()=>api.mounted}));
vi.mock("@/lib/e2ee/native-production-admission",()=>({readProductionAdmission:api.read,approveProductionDmDefault:api.enable,writeProductionConsent:api.write,prepareProductionConversation:api.prepare,ProductionAdmissionError:class extends Error{}}));
vi.mock("@tanstack/react-router",()=>({Link:({to,search,hash,children}:{to:string;search:{section:string};hash:string;children:ReactNode})=><a href={to+"?section="+search.section+"#"+hash}>{children}</a>}));
const policy={setupOwnerId:"owner-a",privateMessagingRequired:true,registeredPrivateDevice:false};
const plain={eligible:true,mode:"opt-in",accountApproved:false,accountWideDm:false,ownApproved:false,peerApproved:false,acceptingNew:true};
const opted={...plain,accountApproved:true,accountWideDm:true};
const settingsPath="/settings?section=account#settings-account-e2ee", devicesPath="/secure-messages?native=true&devices=true";
function mount(placement:"home"|"settings"|"onboarding"|"inbox"="home",viewer="owner-a",onOpenSettings?:()=>void){
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});setCachedViewer(client,viewer);
 return {client,...render(<QueryClientProvider client={client}><I18nProvider><PrivateMessagingSetup ownerId="owner-a" placement={placement} optional={<p>Optional settings</p>} onOpenSettings={onOpenSettings}/></I18nProvider></QueryClientProvider>)};
}
beforeEach(()=>{vi.clearAllMocks();api.mounted=true;localStorage.setItem("incommon:language","en");api.policy.mockResolvedValue(policy);api.read.mockResolvedValue(plain);});
afterEach(()=>localStorage.clear());
describe("required private messaging setup",()=>{
 it.each(["home","inbox"] as const)("returns to incomplete %s setup based on authenticated state, not dismissals",async placement=>{
  localStorage.setItem("onboarding:done","true");const r=mount(placement);
  expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href",settingsPath);
  expect(screen.getByText(privateSetupCopy("en").why)).toBeVisible();
  expect(r.container.querySelector('[data-private-setup="'+placement+'"]')).toBeVisible();
  expect(api.read).toHaveBeenCalledWith("owner-a",undefined,expect.any(AbortSignal));
  expect(api.enable).not.toHaveBeenCalled();expect(api.prepare).not.toHaveBeenCalled();expect(api.write).not.toHaveBeenCalled();
 });
 it("community onboarding can navigate to settings but cannot enroll on a person's behalf",async()=>{
  const go=vi.fn();mount("onboarding","owner-a",go);
  await userEvent.click(await screen.findByRole("button",{name:"Set up my key"}));expect(go).toHaveBeenCalledOnce();
  expect(api.enable).not.toHaveBeenCalled();expect(api.write).not.toHaveBeenCalled();
 });
 it("leads from explicit account confirmation to the separate document, not a false 'complete' badge",async()=>{
  api.enable.mockResolvedValue(opted);mount("settings");
  const list=await screen.findByRole("list");expect(list).toHaveTextContent(privateSetupCopy("en").browser);expect(list).toHaveTextContent(privateSetupCopy("en").compare);
  const allow=await screen.findByRole("button",{name:"Enable for private chats"});expect(api.enable).not.toHaveBeenCalled();expect(screen.queryByRole("link",{name:"Set up my key"})).toBeNull();
  await userEvent.click(allow);expect(api.enable).toHaveBeenCalledWith("owner-a",expect.any(AbortSignal));
  expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href",devicesPath);expect(api.prepare).not.toHaveBeenCalled();
 });
 it.each(["home","inbox","onboarding"] as const)("returns legacy accounts with no portable key to required %s setup",async placement=>{
  api.policy.mockResolvedValue({...policy,registeredPrivateDevice:true,accountRecoveryRequired:true,accountRecoveryConfigured:false});api.read.mockResolvedValue(opted);
  mount(placement);
  expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href",devicesPath);
  expect(screen.getByText(nativeAccountKeyCopy("en").originalBrowser)).toBeVisible();
  expect(screen.queryByRole("link",{name:"Check this browser"})).toBeNull();
 });
 it("shows account recovery in settings without presenting first contact as a fingerprint verification",async()=>{
  api.policy.mockResolvedValue({...policy,registeredPrivateDevice:true,accountRecoveryRequired:true,accountRecoveryConfigured:false});api.read.mockResolvedValue(opted);
  mount("settings");const list=await screen.findByRole("list");
  expect(list).toHaveTextContent(nativeAccountKeyCopy("en").contactTrust);expect(list).not.toHaveTextContent(privateSetupCopy("en").compare);
  expect(await screen.findByRole("link",{name:"Set up my key"})).toHaveAttribute("href",devicesPath);
 });
 it("supplies private-key and first-contact disclosures in all 26 languages",()=>{
  for(const lang of SUPPORTED_LANGUAGES) {
    const labels=nativeAccountKeyCopy(lang);
    expect(Object.keys(labels)).toEqual(Object.keys(nativeAccountKeyCopy("en")));
    expect(Object.values(labels).every(v=>v.trim().length>0)).toBe(true);
    if(lang!=="en")expect(labels.contactTrust).not.toBe(nativeAccountKeyCopy("en").contactTrust);
  }
 });
 it("a device registered elsewhere is not proof this browser is ready",async()=>{
  api.policy.mockResolvedValue({...policy,registeredPrivateDevice:true});api.read.mockResolvedValue(opted);
  const r=mount("inbox");expect(await screen.findByRole("link",{name:"Check this browser"})).toHaveAttribute("href",devicesPath);
  expect(r.container).not.toHaveTextContent("ready to send");r.unmount();
  mount();expect(await screen.findByRole("link",{name:"Check this browser"})).toHaveAttribute("href",devicesPath);expect(api.read).toHaveBeenCalledTimes(2);
 });
 it("waits for the remote policy; old or wrong-owner responses never become voluntary mode",async()=>{
  let end!:(v:unknown)=>void;api.policy.mockReturnValue(new Promise(res=>end=res));mount("inbox");
  expect(screen.queryByRole("link")).toBeNull();expect(screen.queryByText("Optional settings")).toBeNull();
  await act(async()=>end({...policy,setupOwnerId:"owner-b"}));expect(await screen.findByRole("alert")).toBeVisible();expect(api.read).not.toHaveBeenCalled();
  api.policy.mockResolvedValue({birthRequired:false,existing:"disabled"});await userEvent.click(screen.getByRole("button",{name:"Try again"}));
  await waitFor(()=>expect(api.policy).toHaveBeenCalledTimes(2));expect(screen.queryByText("Optional settings")).toBeNull();expect(api.enable).not.toHaveBeenCalled();
 });
 it("withholds old results after a session change",async()=>{
  let end!:(v:unknown)=>void;api.read.mockReturnValue(new Promise(res=>end=res));const r=mount("inbox");
  await waitFor(()=>expect(api.read).toHaveBeenCalledOnce());act(()=>setCachedViewer(r.client,"owner-b"));await act(async()=>end(opted));
  expect(r.container).toBeEmptyDOMElement();expect(api.enable).not.toHaveBeenCalled();
 });
 it("distinguishes confirmed opt-in policy from a disabled build or a different viewer",async()=>{
  api.mounted=false;let r=mount();expect(api.policy).not.toHaveBeenCalled();r.unmount();
  api.mounted=true;r=mount("home","owner-b");expect(api.policy).not.toHaveBeenCalled();r.unmount();
  api.policy.mockResolvedValue({...policy,privateMessagingRequired:false});mount("settings");expect(await screen.findByText("Optional settings")).toBeVisible();expect(api.read).not.toHaveBeenCalled();
 });
 it("supplies all seven explanations for each of the 26 supported languages",()=>{
  expect(SUPPORTED_LANGUAGES).toHaveLength(26);
  for(const lang of SUPPORTED_LANGUAGES){const labels=privateSetupCopy(lang);expect(Object.keys(labels)).toEqual(Object.keys(privateSetupCopy("en")));expect(Object.values(labels).every(v=>v.trim().length>0)).toBe(true);expect(localizeMessage(lang,"PRIVATE_MESSAGING_REQUIRES_ENCRYPTION")).toEqual(labels.blocked);if(lang!=="en")expect(labels.why).not.toBe(privateSetupCopy("en").why);}
 });
});
