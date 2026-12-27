import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setCachedViewer } from "@/lib/viewer-cache";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { NativeDevicePanel } from "./native-device-panel";
const mock=vi.hoisted(()=>({inspect:vi.fn(),inventory:vi.fn(),revoke:vi.fn(),forget:vi.fn(),setup:vi.fn(),resume:vi.fn(),status:vi.fn(),reset:vi.fn(),generate:vi.fn(),restore:vi.fn(),production:false}));
vi.mock("@/lib/e2ee/native-dm-config",async(importOriginal)=>({...await importOriginal<typeof import("@/lib/e2ee/native-dm-config")>(),nativeProductionDmEnabled:()=>mock.production}));
vi.mock("@/lib/e2ee/native-device-management",()=>({inspectNativeLocalDevice:mock.inspect,getNativeDeviceInventory:mock.inventory,revokeNativeDevice:mock.revoke,forgetNativeBrowserDevice:mock.forget,setupOrCheckNativeDevice:mock.setup,resumeNativePendingDevice:mock.resume,readNativeRecoveryStatus:mock.status,resetNativeAccountRecovery:mock.reset}));
vi.mock("@/lib/e2ee/native-account-recovery",()=>({generateAccountRecoveryKey:mock.generate,importAccountRecoveryKey:mock.restore,ACCOUNT_RECOVERY_MAX_BYTES:512,NATIVE_RECOVERY_RESET_CONFIRMATION:"start-fresh-without-history-v1"}));
vi.mock("./native-history-archive-entry",()=>({NativeHistoryArchiveEntry:()=>null}));
const owner="owner_fixture", local={deviceId:"a".repeat(16),state:"ready" as const};
const active={id:local.deviceId,createdAt:"2026-12-24T00:00:00.000Z",revokedAt:null};
beforeEach(()=>{vi.clearAllMocks();mock.production=false;mock.status.mockReset().mockResolvedValue({required:false,configured:false,publicKey:null});mock.setup.mockReset();mock.reset.mockReset();mock.inspect.mockResolvedValue(local);mock.revoke.mockResolvedValue(undefined);mock.forget.mockResolvedValue(true);});
it("loads owner inventory only explicitly, confirms revocation and separately confirms local reset",async()=>{
  const user=userEvent.setup();
  mock.inventory.mockResolvedValueOnce({local,devices:[active]}).mockResolvedValueOnce({local,devices:[{...active,revokedAt:"2026-12-24T01:00:00.000Z"}]});
  render(<NativeDevicePanel ownerId={owner}/>);
  await screen.findByText(local.deviceId);
  expect(mock.inventory).not.toHaveBeenCalled();
  expect(screen.queryByRole("button",{name:"Forget local keys"})).not.toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"Show my devices"}));
  await user.click(await screen.findByRole("button",{name:"Revoke device"}));
  expect(mock.revoke).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button",{name:"Revoke device"}));
  await waitFor(()=>expect(mock.revoke).toHaveBeenCalledWith(owner,local.deviceId));
  await user.click(await screen.findByRole("button",{name:"Forget local keys"}));
  expect(mock.forget).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button",{name:"Forget local keys"}));
  await waitFor(()=>expect(mock.forget).toHaveBeenCalledWith(owner,local.deviceId));
  expect(await screen.findByRole("button",{name:"Set up this device"})).toBeInTheDocument();
  expect(mock.setup).not.toHaveBeenCalled();
});

it("offers the one-time browser-key setup only on deliberate activation",async()=>{
  mock.production=true;mock.inspect.mockResolvedValue(null);
  render(<NativeDevicePanel ownerId={owner}/>);
  await screen.findByRole("heading",{name:"Set up my key"});
  expect(screen.getByRole("button",{name:"Set up my key"})).toBeVisible();
  expect(mock.setup).not.toHaveBeenCalled();expect(mock.inventory).not.toHaveBeenCalled();
});

it("can retry local inspection after an error without enrolling a replacement", async () => {
  mock.production=true;mock.inspect.mockRejectedValueOnce(new Error("locked")).mockResolvedValue(local);
  render(<NativeDevicePanel ownerId={owner}/>);
  await screen.findByRole("alert");
  await userEvent.click(screen.getByRole("button",{name:"Try again"}));
  expect(await screen.findByRole("button",{name:"Check device and refresh"})).toBeVisible();
  expect(screen.queryByText("Browser key checked")).toBeNull();
  expect(mock.setup).not.toHaveBeenCalled();
});

it("does not present a missing device as ready after an authoritative inventory refresh", async () => {
  mock.production=true;mock.inventory.mockResolvedValue({local,devices:[]});
  render(<NativeDevicePanel ownerId={owner}/>);
  await screen.findByRole("button",{name:"Check device and refresh"});
  await userEvent.click(screen.getByRole("button",{name:"Show my devices"}));
  await screen.findByRole("button",{name:"Forget local keys"});
  expect(screen.queryByRole("button",{name:"Check device and refresh"})).toBeNull();
  expect(screen.queryByText("Browser key checked")).toBeNull();
  expect(mock.forget).not.toHaveBeenCalled();
  expect(mock.setup).not.toHaveBeenCalled();
});

it("ties the displayed checked key to its exact browser identity, not merely an active inventory row", async () => {
  mock.production=true;
  const next={deviceId:"b".repeat(16),state:"ready" as const};
  const fingerprint="x".repeat(43);
  mock.setup.mockResolvedValue({deviceId:local.deviceId, fingerprint});
  mock.inventory.mockResolvedValue({local:next,devices:[active,{...active,id:next.deviceId}]});
  const cache=new QueryClient();
  setCachedViewer(cache,owner);
  render(<QueryClientProvider client={cache}><NativeDevicePanel ownerId={owner}/></QueryClientProvider>);
  await userEvent.click(await screen.findByRole("button",{name:"Check device and refresh"}));
  expect(await screen.findByText("Browser key checked")).toBeVisible();
  expect(screen.getByLabelText("Your device fingerprint")).toHaveValue(fingerprint);
  await userEvent.click(screen.getByRole("button",{name:"Show my devices"}));
  await waitFor(()=>expect(screen.queryByText("Browser key checked")).toBeNull());
  expect(screen.queryByLabelText("Your device fingerprint")).toBeNull();
  expect(screen.queryByRole("link",{name:"Back to conversations"})).toBeNull();
  expect(mock.setup).toHaveBeenCalledTimes(1);
});

const fresh = {required:true,configured:false,publicKey:null}, configured = {required:true,configured:true,publicKey:"mock-root"};
const ownCredential = Object.freeze({publicKey:"mock-root"});
const proof = {deviceId:local.deviceId, fingerprint:"x".repeat(43)};
function requiredWorkspace(status: {required:boolean;configured:boolean;publicKey:string|null} = configured, hasDevice = false) {
  mock.production = true;
  mock.status.mockResolvedValue(status); mock.inspect.mockResolvedValue(hasDevice ? local : null);
  mock.setup.mockResolvedValue(proof); mock.restore.mockResolvedValue(ownCredential);
  const cache = new QueryClient(); setCachedViewer(cache, owner);
  return render(<QueryClientProvider client={cache}><NativeDevicePanel ownerId={owner}/></QueryClientProvider>);
}

it("creates no account credential until a key has been exported, saved and first-contact trust explicitly accepted",async()=>{
  const user=userEvent.setup(), secret="synthetic-key-not-for-storage";
  mock.generate.mockResolvedValue({backup:secret,credential:ownCredential});
  requiredWorkspace(fresh);
  await user.click(await screen.findByRole("button",{name:"Create recovery key"}));
  expect(screen.queryByText(secret)).toBeNull();
  const saved=screen.getByRole("checkbox",{name:"I saved the key"}), submit=screen.getByRole("button",{name:"Save"});
  expect(saved).toBeDisabled(); expect(submit).toBeDisabled();
  await user.click(screen.getByRole("button",{name:"Copy private key"}));
  expect(await navigator.clipboard.readText()).toBe(secret);
  await user.click(saved);
  expect(submit).toBeDisabled(); expect(mock.setup).not.toHaveBeenCalled();
  await user.click(screen.getByRole("checkbox",{name:"Use first-contact trust"}));
  mock.status.mockResolvedValue(configured);
  await user.click(submit);
  expect(await screen.findByText("Browser key checked")).toBeVisible();
  expect(mock.setup).toHaveBeenCalledWith(owner,"enroll",ownCredential,"tofu-v1");
  expect(JSON.stringify(localStorage)).not.toContain(secret);
  expect(screen.queryByRole("button",{name:"Copy private key"})).toBeNull();
});

it("imports a bounded local text file only on explicit submit; wrong keys cannot enroll or reset the browser",async()=>{
  const user=userEvent.setup(); requiredWorkspace();
  const input=await screen.findByLabelText("Choose a .txt key file");
  let reads=0;
  const oversized=new File(["x".repeat(513)],"key.txt",{type:"text/plain"});
  Object.defineProperty(oversized,"text",{value:()=>{reads++;return Promise.resolve("");}});
  await user.upload(input,oversized);
  expect(await screen.findByRole("alert")).toHaveTextContent("The key does not match");
  expect(reads).toBe(0);
  const file=new File(["fixture-root"],"my-key.txt",{type:"text/plain"});
  Object.defineProperty(file,"text",{value:async()=>{reads++;return "fixture-root";}});
  await user.upload(input,file);
  expect(reads).toBe(1); expect(mock.restore).not.toHaveBeenCalled(); expect(mock.setup).not.toHaveBeenCalled();
  mock.restore.mockResolvedValueOnce({publicKey:"not-mine"});
  await user.click(screen.getByRole("checkbox",{name:"Use first-contact trust"}));
  await user.click(screen.getByRole("button",{name:"Connect as a new device"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("The key does not match");
  expect(mock.setup).not.toHaveBeenCalled(); expect(mock.forget).not.toHaveBeenCalled(); expect(mock.reset).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText("Paste recovery key"),"fixture-root");
  await user.click(screen.getByRole("checkbox",{name:"Use first-contact trust"}));
  await user.click(screen.getByRole("button",{name:"Connect as a new device"}));
  expect(await screen.findByText("Browser key checked")).toBeVisible();
  expect(mock.setup).toHaveBeenCalledWith(owner,"enroll",ownCredential,"tofu-v1");
});

it("keeps an existing device usable without a recovery file and never sets first-contact trust on an ordinary check",async()=>{
  const user=userEvent.setup(); requiredWorkspace(configured,true);
  expect(await screen.findByRole("button",{name:"Use first-contact trust"})).toBeVisible();
  expect(screen.queryByLabelText("Paste recovery key")).toBeNull();
  await user.click(screen.getByRole("button",{name:"Check device and refresh"}));
  expect(mock.setup).toHaveBeenLastCalledWith(owner,"check");
  await user.click(screen.getByRole("button",{name:"Use first-contact trust"}));
  expect(mock.setup).toHaveBeenLastCalledWith(owner,"check",undefined,"tofu-v1");
  expect(screen.queryByRole("button",{name:"Use first-contact trust"})).toBeNull();
});

it("protects the original browser when a legacy account already owns a device",async()=>{
  const user=userEvent.setup();
  mock.generate.mockResolvedValue({backup:"fixture",credential:ownCredential});
  requiredWorkspace(fresh);
  await user.click(await screen.findByRole("button",{name:"Create recovery key"}));
  await user.click(screen.getByRole("button",{name:"Copy private key"}));
  await user.click(screen.getByRole("checkbox",{name:"I saved the key"}));
  await user.click(screen.getByRole("checkbox",{name:"Use first-contact trust"}));
  mock.setup.mockRejectedValueOnce(Error("NATIVE_RECOVERY_EXISTING_DEVICE_REQUIRED"));
  await user.click(screen.getByRole("button",{name:"Save"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("already set up for your messages");
  expect(screen.queryByRole("button",{name:"Create recovery key"})).toBeNull();
  expect(mock.reset).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button",{name:"I lost my key"}));
  expect(screen.getByRole("alert")).toHaveTextContent("revokes all your existing devices");
  expect(screen.getByRole("button",{name:"Create recovery key"})).toBeVisible();
  expect(mock.reset).not.toHaveBeenCalled();
  expect(mock.forget).not.toHaveBeenCalled();expect(mock.revoke).not.toHaveBeenCalled();
});

it("fails closed when the owner’s recovery policy cannot be confirmed and allows a deliberate retry",async()=>{
  mock.production=true;mock.status.mockRejectedValueOnce(Error("network"));
  mock.inspect.mockResolvedValue(null);
  render(<NativeDevicePanel ownerId={owner}/>);
  await screen.findByRole("alert");
  expect(screen.queryByRole("button",{name:"Set up my key"})).toBeNull();
  await userEvent.click(screen.getByRole("button",{name:"Try again"}));
  expect(await screen.findByRole("button",{name:"Set up my key"})).toBeVisible();
  expect(mock.setup).not.toHaveBeenCalled();expect(mock.generate).not.toHaveBeenCalled();
});

it("offers a local text download and releases the backup URL without enrolling on download",async()=>{
  const user=userEvent.setup();
  const oldCreate=Object.getOwnPropertyDescriptor(URL,"createObjectURL"), oldRevoke=Object.getOwnPropertyDescriptor(URL,"revokeObjectURL");
  const create=vi.fn(()=> "blob:local-account-key"), revoke=vi.fn();
  const click=vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(function(this:HTMLAnchorElement) {
    expect(this.download).toBe("incommon-account-recovery-key.txt"); expect(this.href).toBe("blob:local-account-key");
  });
  Object.defineProperty(URL,"createObjectURL",{configurable:true,value:create});Object.defineProperty(URL,"revokeObjectURL",{configurable:true,value:revoke});
  try {
    mock.generate.mockResolvedValue({backup:"fixture",credential:ownCredential});
    requiredWorkspace(fresh,true);
    await user.click(await screen.findByRole("button",{name:"Create recovery key"}));
    await user.click(screen.getByRole("button",{name:"Download recovery key"}));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({type:"text/plain;charset=utf-8"}));
    expect(click).toHaveBeenCalledOnce();expect(mock.setup).not.toHaveBeenCalled();
    await user.click(screen.getByRole("checkbox",{name:"I saved the key"}));
    await user.click(screen.getByRole("checkbox",{name:"Use first-contact trust"}));
    mock.status.mockResolvedValue(configured);
    await user.click(screen.getByRole("button",{name:"Save"}));
    expect(mock.setup).toHaveBeenCalledWith(owner,"check",ownCredential,"tofu-v1");
    await waitFor(()=>expect(revoke).toHaveBeenCalledWith("blob:local-account-key"),{timeout:2_000});
  } finally {
    click.mockRestore();
    if(oldCreate) Object.defineProperty(URL,"createObjectURL",oldCreate); else Reflect.deleteProperty(URL,"createObjectURL");
    if(oldRevoke) Object.defineProperty(URL,"revokeObjectURL",oldRevoke); else Reflect.deleteProperty(URL,"revokeObjectURL");
  }
});

it.each(["confirmed","unknown"] as const)("never starts fresh automatically; requires a new file, acknowledgement and typing RESET (%s)",async result=>{
  const user=userEvent.setup(), next=Object.freeze({publicKey:"new-root"});
  const oldCreate=Object.getOwnPropertyDescriptor(URL,"createObjectURL"), oldRevoke=Object.getOwnPropertyDescriptor(URL,"revokeObjectURL");
  Object.defineProperty(URL,"createObjectURL",{configurable:true,value:()=> "blob:new-key"});
  Object.defineProperty(URL,"revokeObjectURL",{configurable:true,value:()=>{}});
  const click=vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(function(this:HTMLAnchorElement){
    expect(this.download).toBe("incommon-new-account-key.txt");
  });
  try {
    mock.generate.mockResolvedValue({backup:"replacement-not-on-server",credential:next});
    if(result==="confirmed")mock.reset.mockResolvedValue({reset:true,publicKey:next.publicKey,version:2,revokedDevices:1});
    else mock.reset.mockRejectedValue(Error("connection lost"));
    requiredWorkspace();
    await user.click(await screen.findByRole("button",{name:"I lost my key"}));
    expect(screen.getByRole("alert")).toHaveTextContent("revokes all your existing devices");
    await user.click(screen.getByRole("button",{name:"Create recovery key"}));
    const reset=screen.getByRole("button",{name:"Reset encrypted inbox"}), saved=screen.getByRole("checkbox",{name:"I saved the key"});
    expect(saved).toBeDisabled(); expect(reset).toBeDisabled();
    expect(screen.queryByRole("button",{name:"Copy private key"})).toBeNull();
    await user.click(screen.getByRole("button",{name:"Download recovery key"}));
    await user.click(saved);
    const confirmation=screen.getByRole("textbox",{name:/to confirm, type/i});
    await user.type(confirmation,"RESE"); expect(reset).toBeDisabled(); expect(mock.reset).not.toHaveBeenCalled();
    await user.type(confirmation,"T"); await user.click(reset);
    expect(mock.reset).toHaveBeenCalledExactlyOnceWith(owner,next,"start-fresh-without-history-v1",expect.any(AbortSignal));
    if(result==="confirmed") {
      expect(await screen.findByText(/your key was replaced/i)).toBeVisible();
      expect(screen.getByLabelText("Paste recovery key")).toHaveValue("");
    } else {
      expect(await screen.findByRole("alert")).toHaveTextContent("The reset could not be confirmed");
      expect(screen.queryByRole("button",{name:"Reset encrypted inbox"})).toBeNull();
      expect(screen.queryByRole("button",{name:"Create recovery key"})).toBeNull();
    }
    expect(mock.setup).not.toHaveBeenCalled();expect(mock.forget).not.toHaveBeenCalled();expect(mock.revoke).not.toHaveBeenCalled();
  } finally {
    click.mockRestore();
    if(oldCreate) Object.defineProperty(URL,"createObjectURL",oldCreate); else Reflect.deleteProperty(URL,"createObjectURL");
    if(oldRevoke) Object.defineProperty(URL,"revokeObjectURL",oldRevoke); else Reflect.deleteProperty(URL,"revokeObjectURL");
  }
});

it("finishes an interrupted registration only after the user checks the matching active device",async()=>{
  // The initial view predates the accepted enrollment and still sees no root.
  mock.production=true;mock.status.mockResolvedValueOnce(fresh).mockResolvedValue(configured);
  const pending={...local,state:"pending" as const};
  mock.inspect.mockResolvedValue(pending);
  mock.inventory.mockResolvedValue({local:pending,devices:[active]});
  mock.resume.mockResolvedValue(proof);
  const cache=new QueryClient();setCachedViewer(cache,owner);
  render(<QueryClientProvider client={cache}><NativeDevicePanel ownerId={owner}/></QueryClientProvider>);
  await screen.findByText(local.deviceId);
  expect(screen.queryByRole("button",{name:"Check device and refresh"})).toBeNull();
  await userEvent.click(screen.getByRole("button",{name:"Show my devices"}));
  const check=await screen.findByRole("button",{name:"Check device and refresh"});
  expect(mock.resume).not.toHaveBeenCalled();
  await userEvent.click(check);
  expect(await screen.findByText("Browser key checked")).toBeVisible();
  expect(mock.resume).toHaveBeenCalledExactlyOnceWith(owner,local.deviceId);
  expect(mock.status).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button",{name:"Create recovery key"})).toBeNull();
  expect(mock.setup).not.toHaveBeenCalled();expect(mock.reset).not.toHaveBeenCalled();
  expect(mock.revoke).not.toHaveBeenCalled();expect(mock.forget).not.toHaveBeenCalled();
});
