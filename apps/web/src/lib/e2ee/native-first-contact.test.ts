import { describe, expect, it } from "vitest";
import type { DeviceRecord } from "./native-dm-device.mjs";
import { planFirstContactPins, summarizeFirstContact } from "./native-first-contact";
const peer:DeviceRecord = {origin:"https://www.incommon.rocks",expectedOwnerId:"peer",accountUuid:"uuid",deviceId:"device-1",bindingPublicKey:"key-1",mlsPublicKey:"mls-1"};
const viewer="viewer", empty=new Set<string>();

describe("explicit first-contact trust profile",()=>{
  it("never turns a directory read into independent verification, and requires local opt-in to plan first use",()=>{
    const strict=summarizeFirstContact(viewer,[],[peer],false); expect(strict.firstUseDeviceIds).toEqual([]);expect(strict.trustedDeviceIds).toEqual([]);
    const eligible=summarizeFirstContact(viewer,[],[peer],true);expect(eligible.firstUseDeviceIds).toEqual([peer.deviceId]);expect(eligible.pinnedDeviceIds).toEqual([]);
    expect(()=>planFirstContactPins(viewer,[],[peer],empty,[peer.deviceId],false)).toThrow();
    expect(()=>planFirstContactPins(viewer,[],[peer],empty,[],true)).toThrow();
    const pins=planFirstContactPins(viewer,[],[peer],empty,[peer.deviceId],true);
    expect(pins).toEqual([{...peer,trust:"tofu-v1"}]);
    const next=summarizeFirstContact(viewer,pins,[peer],true);expect(next.pinnedDeviceIds).toEqual([]);expect(next.tofuDeviceIds).toEqual([peer.deviceId]);expect(next.trustedDeviceIds).toEqual([peer.deviceId]);
    expect(planFirstContactPins(viewer,pins,[peer],empty,[],true)).toEqual([]);
    expect(()=>planFirstContactPins(viewer,pins,[peer],empty,[],false)).toThrow();
  });
  it("rejects silently changed account UUID, key, additional device and own device",()=>{
    const pins=planFirstContactPins(viewer,[],[peer],empty,[peer.deviceId],true);
    for (const changed of [{...peer,accountUuid:"new"},{...peer,bindingPublicKey:"new"},{...peer,deviceId:"new",accountUuid:"new"},{...peer,deviceId:"new"}]){
      const summary=summarizeFirstContact(viewer,pins,[changed],true);
      expect(summary.firstUseDeviceIds).toEqual([]);expect(summary.changedDeviceIds).toContain(changed.deviceId);
      expect(()=>planFirstContactPins(viewer,pins,[changed],empty,[changed.deviceId],true)).toThrow();
    }
    const own={...peer,expectedOwnerId:viewer};expect(()=>planFirstContactPins(viewer,[],[own],empty,[own.deviceId],true)).toThrow();
    expect(()=>planFirstContactPins(viewer,[],[peer,{...peer,deviceId:"device-2"}],empty,[peer.deviceId,"device-2"],true)).toThrow();
  });
  it("manual verification upgrades exact first-use provenance, does not overwrite same-id conflict",()=>{
    const pins=planFirstContactPins(viewer,[],[peer],empty,[peer.deviceId],true);
    expect(planFirstContactPins(viewer,pins,[peer],new Set([peer.deviceId]),[],true)).toEqual([{...peer,trust:"verified"}]);
    expect(()=>planFirstContactPins(viewer,pins,[{...peer,mlsPublicKey:"changed"}],new Set([peer.deviceId]),[],true)).toThrow();
    const newDevice={...peer,deviceId:"device-2"};expect(planFirstContactPins(viewer,pins,[newDevice],new Set([newDevice.deviceId]),[],true)).toEqual([{...newDevice,trust:"verified"}]);
    expect(()=>planFirstContactPins(viewer,[],[peer],empty,["unknown"],true)).toThrow();
  });
});
