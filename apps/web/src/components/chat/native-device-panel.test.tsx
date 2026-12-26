import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { NativeDevicePanel } from "./native-device-panel";
const mock=vi.hoisted(()=>({inspect:vi.fn(),inventory:vi.fn(),revoke:vi.fn(),forget:vi.fn(),setup:vi.fn(),production:false}));
vi.mock("@/lib/e2ee/native-dm-config",async(importOriginal)=>({...await importOriginal<typeof import("@/lib/e2ee/native-dm-config")>(),nativeProductionDmEnabled:()=>mock.production}));
vi.mock("@/lib/e2ee/native-device-management",()=>({inspectNativeLocalDevice:mock.inspect,getNativeDeviceInventory:mock.inventory,revokeNativeDevice:mock.revoke,forgetNativeBrowserDevice:mock.forget,setupOrCheckNativeDevice:mock.setup}));
vi.mock("./native-history-archive-entry",()=>({NativeHistoryArchiveEntry:()=>null}));
const owner="owner_fixture", local={deviceId:"a".repeat(16),state:"ready" as const};
const active={id:local.deviceId,createdAt:"2026-12-24T00:00:00.000Z",revokedAt:null};
beforeEach(()=>{vi.clearAllMocks();mock.production=false;mock.inspect.mockResolvedValue(local);mock.revoke.mockResolvedValue(undefined);mock.forget.mockResolvedValue(true);});
it("loads owner inventory only explicitly, confirms revocation and separately confirms local reset",async()=>{
  const user=userEvent.setup();
  mock.inventory.mockResolvedValueOnce({local,devices:[active]}).mockResolvedValueOnce({local,devices:[{...active,revokedAt:"2026-12-24T01:00:00.000Z"}]});
  render(<NativeDevicePanel ownerId={owner}/>);
  await screen.findByText(local.deviceId);
  expect(mock.inventory).not.toHaveBeenCalled();
  expect(screen.queryByRole("button",{name:"Forget local keys"})).not.toBeInTheDocument();
  await user.click(screen.getByRole("button",{name:"Load devices"}));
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
