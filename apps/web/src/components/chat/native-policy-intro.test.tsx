import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
import { act,render,screen,waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { setCachedViewer } from "@/lib/viewer-cache";
import { I18nProvider,SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { nativePolicyIntroCopy } from "@/lib/i18n/native-policy-intro";
import { NativePolicyIntro,nativePolicyIntroStorageKey } from "./native-policy-intro";

const fixture=vi.hoisted(()=>({status:vi.fn(),backup:false,group:true}));
vi.mock("@/lib/e2ee/native-dm-config",()=>({
  nativeGroupEnabled:()=>fixture.group,
  nativeHistoryArchiveEnabled:()=>fixture.backup,
  nativeDevicePath:"/secure-messages?native=true&devices=true",
}));
vi.mock("@/utils/trpc",()=>({trpcClient:{chat:{nativeEncryptionPolicyStatus:{query:fixture.status}}}}));
const title="Get ready for encrypted private messages";
function mount(owner="existing-owner",viewer=owner){
  const cache=new QueryClient({defaultOptions:{queries:{retry:false}}});
  setCachedViewer(cache,viewer);
  const component=(id:string)=><QueryClientProvider client={cache}><I18nProvider><NativePolicyIntro ownerId={id}/></I18nProvider></QueryClientProvider>;
  const view=render(component(owner));
  return {cache,...view,switchOwner(id:string){act(()=>setCachedViewer(cache,id));view.rerender(component(id));}};
}
beforeEach(()=>{
  vi.clearAllMocks();localStorage.clear();localStorage.setItem("incommon:language","en");
  fixture.backup=false;fixture.group=true;
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT","true");
});
afterEach(()=>{vi.unstubAllEnvs();localStorage.clear();});
describe("existing native policy introduction",()=>{
  it("does not fetch or display anything when the build is OFF",()=>{
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT","false");
    mount();expect(fixture.status).not.toHaveBeenCalled();expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
  it("does not query when route principal is not the active viewer",()=>{
    mount("stale-owner","new-owner");expect(fixture.status).not.toHaveBeenCalled();expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
  it("does not claim encryption from flags alone when durable policy is disabled or unreadable",async()=>{
    fixture.status.mockResolvedValue({birthRequired:true,existing:"disabled"});
    const view=mount();await waitFor(()=>expect(fixture.status).toHaveBeenCalledOnce());
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    view.unmount();fixture.status.mockRejectedValue(Error("no policy"));
    mount();await waitFor(()=>expect(fixture.status).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(title)).not.toBeInTheDocument();
  });
  it("shows frozen state, actual setup link and honest unavailable/key-loss copy without keys or auto-enrollment",async()=>{
    fixture.status.mockResolvedValue({birthRequired:true,existing:"frozen"});
    mount();
    expect(await screen.findByRole("region",{name:title})).toBeVisible();
    expect(screen.getByText("Encryption transition pending")).toBeVisible();
    expect(screen.getByText(/not retroactively end-to-end encrypted/)).toBeVisible();
    expect(screen.getByText(/History backups are unavailable in this build/)).toBeVisible();
    expect(screen.getByRole("link",{name:"Set up encryption"})).toHaveAttribute("href","/secure-messages?native=true&devices=true");
    expect(screen.queryByRole("link",{name:"Encrypted history archive"})).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(localStorage.getItem(nativePolicyIntroStorageKey("existing-owner"))).toBeNull();
  });
  it("links to actual backup tools only when available, with download, paste and read-only limitations",async()=>{
    fixture.backup=true;fixture.status.mockResolvedValue({birthRequired:true,existing:"complete"});
    mount();await screen.findByRole("region",{name:title});
    expect(screen.getByText(/Download and keep its recovery key; paste it later/)).toBeVisible();
    expect(screen.getByText(/Losing keys without a backup may mean losing old messages/)).toBeVisible();
    expect(screen.getByRole("link",{name:"Encrypted history archive"})).toHaveAttribute("href","/secure-messages?native=true&devices=true#native-history-archive");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
  it("acknowledges only an explicit action, once per browser and account, and shares the acknowledgement across tabs",async()=>{
    fixture.status.mockResolvedValue({birthRequired:true,existing:"complete"});
    const user=userEvent.setup(), view=mount();await screen.findByRole("region",{name:title});
    await user.click(screen.getByRole("button",{name:"Close"}));
    expect(screen.queryByRole("region",{name:title})).not.toBeInTheDocument();
    expect(localStorage.getItem(nativePolicyIntroStorageKey("existing-owner"))).toBe("seen");
    view.unmount();fixture.status.mockClear();
    const seen=mount();expect(screen.queryByRole("region",{name:title})).not.toBeInTheDocument();expect(fixture.status).not.toHaveBeenCalled();
    seen.switchOwner("new-owner");expect(await screen.findByRole("region",{name:title})).toBeVisible();
    expect(localStorage.getItem(nativePolicyIntroStorageKey("new-owner"))).toBeNull();
    act(()=>window.dispatchEvent(new StorageEvent("storage",{key:nativePolicyIntroStorageKey("new-owner"),newValue:"seen"})));
    expect(screen.queryByRole("region",{name:title})).not.toBeInTheDocument();
  });
  it("hides immediately on account switch while a stale route remains mounted",async()=>{
    fixture.status.mockResolvedValue({birthRequired:true,existing:"complete"});
    const {cache}=mount();await screen.findByRole("region",{name:title});
    act(()=>setCachedViewer(cache,"other-account"));
    expect(screen.queryByRole("region",{name:title})).not.toBeInTheDocument();
  });
  it("uses explicit localized copy in all 26 languages",()=>{
    const en=nativePolicyIntroCopy("en");
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for(const language of SUPPORTED_LANGUAGES){
      const copy=nativePolicyIntroCopy(language);
      expect(Object.keys(copy).sort(),language).toEqual(Object.keys(en).sort());
      for(const value of Object.values(copy))expect(value.trim().length,language).toBeGreaterThan(0);
      if(language!=="en")expect(copy.scope,language).not.toBe(en.scope);
    }
  });
});
