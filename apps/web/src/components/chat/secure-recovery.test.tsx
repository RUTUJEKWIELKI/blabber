import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { secureRecoveryCopy, RESET_CONFIRMATION } from "@/lib/i18n/secure-recovery";
import { SecureRecovery, type RecoverySession, type RecoveryStatus } from "./secure-recovery";
const en=secureRecoveryCopy("en"), blank={hasKey:false,hasBackup:false,ready:false,confirmed:false}, remote={hasKey:true,hasBackup:true,ready:true,confirmed:false};
const secret="DEMO SECRET ONLY FOR THIS FIXTURE";
function mount(initial:RecoveryStatus, bound=true) {
  const state={...initial};const onReset=vi.fn();
  const api={recoveryStatus:vi.fn(async()=>({...state})),setupRecovery:vi.fn(async()=>secret),
    acknowledgeRecoverySaved:vi.fn(async()=>{Object.assign(state,remote,{confirmed:true});}),
    restoreRecovery:vi.fn(async(_key:string)=>{Object.assign(state,remote,{confirmed:true});return {imported:2,total:3};}),resetAccount:vi.fn(async()=>{})} satisfies RecoverySession;
  const view=render(<I18nProvider><SecureRecovery session={api} boundAccount={bound} onReset={onReset}><p>Private workspace</p></SecureRecovery></I18nProvider>);
  return {api,state,onReset,...view};
}
beforeEach(()=>{localStorage.setItem("incommon:language","en");});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();localStorage.clear();sessionStorage.clear();});
describe("secure inbox recovery",()=>{
  it("requires a user-initiated download and explicit acknowledgement before enabling the workspace",async()=>{
    const {api}=mount(blank);const setup=await screen.findByRole("button",{name:en.setup});expect(api.setupRecovery).not.toHaveBeenCalled();fireEvent.click(setup);
    const saved=await screen.findByRole("button",{name:en.saved});expect(saved).toBeDisabled();expect(screen.queryByText(secret)).not.toBeInTheDocument();
    const original=globalThis.URL;const createObjectURL=vi.fn(()=>"blob:fixture");const revokeObjectURL=vi.fn();class Stub extends original {static createObjectURL=createObjectURL; static revokeObjectURL=revokeObjectURL;};vi.stubGlobal("URL",Stub);
    const downloads:string[]=[];vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(function(this:HTMLAnchorElement){downloads.push(this.download);});
    fireEvent.click(screen.getByRole("button",{name:en.download}));expect(downloads).toEqual(["incommon-recovery-key.txt"]);expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(api.acknowledgeRecoverySaved).not.toHaveBeenCalled();expect(screen.queryByText("Private workspace")).not.toBeInTheDocument();fireEvent.click(saved);
    expect(await screen.findByText("Private workspace")).toBeVisible();expect(JSON.stringify(localStorage)+JSON.stringify(sessionStorage)).not.toContain(secret);
  });
  it("requires restore when the remote backup exists but this device has not confirmed it",async()=>{
    const {api}=mount(remote);const input=await screen.findByLabelText(en.paste);expect(input).toHaveAttribute("type","password");
    api.restoreRecovery.mockRejectedValueOnce(new Error("invalid-recovery-key"));fireEvent.change(input,{target:{value:"wrong"}});fireEvent.click(screen.getByRole("button",{name:en.restore}));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.invalid);expect(input).toHaveValue("");expect(screen.queryByText("Private workspace")).toBeNull();
    fireEvent.change(input,{target:{value:secret}});fireEvent.click(screen.getByRole("button",{name:en.restore}));expect(await screen.findByText("Private workspace")).toBeVisible();expect(screen.getByRole("status")).toHaveTextContent("2/3");
    expect(api.setupRecovery).not.toHaveBeenCalled();
  });
  it("offers guarded restore instead of overwriting partial remote secret storage",async()=>{
    const {api}=mount({...remote,hasBackup:false,ready:false});expect(await screen.findByLabelText(en.paste)).toBeVisible();expect(screen.getByText(en.partial)).toBeVisible();expect(api.setupRecovery).not.toHaveBeenCalled();
  });
  it("permits an explicit managed reset after a lost first device prevents initial enrollment",async()=>{
    const {api}=mount(blank);const setup=await screen.findByRole("button",{name:en.setup});expect(screen.queryByRole("button",{name:en.lost})).toBeNull();
    api.setupRecovery.mockRejectedValueOnce(new Error("recovery-unavailable"));fireEvent.click(setup);expect(await screen.findByRole("alert")).toHaveTextContent(en.failure);
    fireEvent.click(screen.getByRole("button",{name:en.lost}));expect(screen.getByText(en.loss)).toBeVisible();expect(screen.getByRole("button",{name:en.reset})).toBeDisabled();expect(api.resetAccount).not.toHaveBeenCalled();
  });
  it("never resets on a lost-key click; only a typed confirmation triggers the managed reset",async()=>{
    const {api,onReset}=mount(remote);fireEvent.click(await screen.findByRole("button",{name:en.lost}));const reset=screen.getByRole("button",{name:en.reset});expect(reset).toBeDisabled();expect(screen.getByText(en.loss)).toBeVisible();
    const input=screen.getByRole("textbox");fireEvent.change(input,{target:{value:"no"}});expect(reset).toBeDisabled();expect(api.resetAccount).not.toHaveBeenCalled();fireEvent.change(input,{target:{value:RESET_CONFIRMATION}});fireEvent.click(reset);
    await waitFor(()=>expect(onReset).toHaveBeenCalledOnce());expect(api.resetAccount).toHaveBeenCalledWith(true);expect(api.setupRecovery).not.toHaveBeenCalled();
  });
  it("does not offer an identity reset to legacy Matrix-only accounts",async()=>{const {api}=mount(remote,false);await screen.findByLabelText(en.paste);expect(screen.queryByRole("button",{name:en.lost})).toBeNull();expect(api.resetAccount).not.toHaveBeenCalled();});
  it("does not reopen old UI after an outstanding key restore finishes after unmount",async()=>{const {api,unmount}=mount(remote);const input=await screen.findByLabelText(en.paste);let done!:(report:{imported:number;total:number})=>void;api.restoreRecovery.mockImplementationOnce(()=>new Promise(r=>{done=r;}));fireEvent.change(input,{target:{value:secret}});fireEvent.click(screen.getByRole("button",{name:en.restore}));unmount();await act(async()=>done({imported:1,total:1}));expect(api.recoveryStatus).toHaveBeenCalledTimes(1);});
  function switchSession(rendered: ReturnType<typeof mount>, next: RecoverySession) {
    rendered.rerender(<I18nProvider><SecureRecovery session={next} boundAccount onReset={rendered.onReset}><p>Private workspace</p></SecureRecovery></I18nProvider>);
  }
  it("drops a confirmed workspace immediately when a different session is checking recovery", async () => {
    const view=mount({...remote, confirmed:true});
    expect(await screen.findByText("Private workspace")).toBeVisible();
    let finish!: (value: RecoveryStatus) => void;
    const second={...view.api, recoveryStatus:vi.fn(() => new Promise<RecoveryStatus>(r=>{finish=r;}))};
    switchSession(view, second);
    expect(screen.queryByText("Private workspace")).not.toBeInTheDocument();
    await act(async()=>finish(remote));
    expect(await screen.findByLabelText(en.paste)).toHaveValue("");
  });
  it("does not offer another account's pending recovery key for download or acknowledgement", async () => {
    const view=mount(blank);
    fireEvent.click(await screen.findByRole("button",{name:en.setup}));
    expect(await screen.findByRole("button",{name:en.download})).toBeVisible();
    const second={...view.api, recoveryStatus:vi.fn(async()=>remote)};
    switchSession(view, second);
    expect(screen.queryByRole("button",{name:en.download})).not.toBeInTheDocument();
    expect(await screen.findByLabelText(en.paste)).toHaveValue("");
    expect(view.api.acknowledgeRecoverySaved).not.toHaveBeenCalled();
  });
  it("discards unsent recovery input and reset confirmation when a connection is replaced", async () => {
    const view=mount(remote);
    fireEvent.change(await screen.findByLabelText(en.paste),{target:{value:secret}});
    switchSession(view,{...view.api});
    expect(await screen.findByLabelText(en.paste)).toHaveValue("");
    fireEvent.click(screen.getByRole("button",{name:en.lost}));
    fireEvent.change(screen.getByRole("textbox"),{target:{value:RESET_CONFIRMATION}});
    switchSession(view,{...view.api});
    expect(await screen.findByLabelText(en.paste)).toBeVisible();
    expect(screen.queryByRole("button",{name:en.reset})).toBeNull();
    expect(view.api.resetAccount).not.toHaveBeenCalled();
  });
  it("does not acknowledge an unrelated backup as the one that was downloaded", async () => {
    const view=mount(blank);
    fireEvent.click(await screen.findByRole("button",{name:en.setup}));
    const original=globalThis.URL;
    class Stub extends original { static createObjectURL=()=> "blob:fixture"; static revokeObjectURL=()=>{}; }
    vi.stubGlobal("URL",Stub);
    vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(()=>{});
    fireEvent.click(await screen.findByRole("button",{name:en.download}));
    // A previous device marker on its own does not authorize acknowledging this key.
    view.api.recoveryStatus.mockResolvedValueOnce({...remote,confirmed:true});
    view.api.acknowledgeRecoverySaved.mockRejectedValueOnce(new Error("network"));
    fireEvent.click(screen.getByRole("button",{name:en.saved}));
    expect(await screen.findByRole("alert")).toHaveTextContent(en.failure);
    expect(view.api.acknowledgeRecoverySaved).toHaveBeenCalledOnce();
    expect(screen.queryByText("Private workspace")).toBeNull();
  });
  it("localizes warnings, identity changes and recovery actions in all supported languages",()=>{for(const lang of SUPPORTED_LANGUAGES){const c=secureRecoveryCopy(lang);expect(Object.keys(c)).toEqual(Object.keys(en));expect(Object.values(c).every(v=>v.trim().length>0)).toBe(true);if(lang!=="en"){expect(c.loss).not.toBe(en.loss);expect(c.showRecovered).not.toBe(en.showRecovered);}}});
});
