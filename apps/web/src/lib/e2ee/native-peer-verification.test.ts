import { describe, expect, it, vi } from "vitest";
import type { DeviceRecord } from "./native-dm-device.mjs";
import { planVerifiedPins, summarizeLocalPins } from "./native-peer-pin-history";
import { verifiedRosterDeviceIds, verifyRosterFingerprints } from "./native-peer-verification";

const record = (id: string, key: string): DeviceRecord => ({
  origin: "https://www.incommon.rocks", expectedOwnerId: "owner_" + id,
  accountUuid: "00000000-0000-4000-8000-000000000001", deviceId: id,
  bindingPublicKey: key, mlsPublicKey: key,
});
const a = record("a", "key-a"), b = record("b", "key-b");
const changed = record("a", "changed");
const fingerprint = async (value: DeviceRecord) => value.bindingPublicKey;
function vault() {
  const local = new Map<string, DeviceRecord>();
  const pinPeer = vi.fn(async (value: DeviceRecord) => { local.set(value.deviceId, value); });
  return {
    pinPeer,
    confirmRosterPins: vi.fn(async (peers: DeviceRecord[], fingerprints: Record<string,string>) => {
      const writes = planVerifiedPins([...local.values()], peers, new Set(Object.keys(fingerprints)));
      for (const peer of writes) await pinPeer(peer);
    }),
    assertPinned: vi.fn(async (value: DeviceRecord) => {
      if (JSON.stringify(local.get(value.deviceId)) !== JSON.stringify(value)) throw Error("not pinned");
    }),

  };
}
describe("reusing independently verified exact device identities", () => {
  it("reuses a local pin across setup without writing a new pin", async () => {
    const device = vault();
    await verifyRosterFingerprints(device, [a], {a:"key-a"}, fingerprint, true);
    expect(await verifiedRosterDeviceIds(device, [a,b])).toEqual(["a"]);
    await verifyRosterFingerprints(device, [a], {}, fingerprint, true);
    expect(device.pinPeer).toHaveBeenCalledTimes(1);
    await expect(verifyRosterFingerprints(device, [a], {}, fingerprint, false)).rejects.toThrow();
  });
  it("rejects foreign/missing/changed records and never trusts a directory identifier", async () => {
    const device = vault();
    await verifyRosterFingerprints(device, [a], {a:"key-a"}, fingerprint, true);
    expect(await verifiedRosterDeviceIds(device, [a,changed,b])).toEqual([]);
    await expect(verifyRosterFingerprints(device, [changed], {}, fingerprint, true)).rejects.toThrow();
    await expect(verifyRosterFingerprints(device, [b], {}, fingerprint, true)).rejects.toThrow();
    await expect(verifyRosterFingerprints(device, [a], {a:"key-a",b:"key-b"}, fingerprint, true)).rejects.toThrow();
    expect(device.pinPeer).toHaveBeenCalledTimes(1);
  });
  it("checks all proof before persisting a new pin", async () => {
    const device = vault();
    await expect(verifyRosterFingerprints(device, [a,b], {a:"key-a",b:"wrong"}, fingerprint, true)).rejects.toThrow();
    expect(device.pinPeer).not.toHaveBeenCalled();
    await verifyRosterFingerprints(device, [a,b], {a:"key-a",b:"key-b"}, fingerprint, true);
    expect(await verifiedRosterDeviceIds(device, [a,b])).toEqual(["a","b"]);
    expect(await verifiedRosterDeviceIds(vault(), [a,b])).toEqual([]);
  });
});


describe("read-only account-scoped contact history", () => {
  const nextId = {...a, deviceId:"new-device"};
  const nextAccount = {...nextId, accountUuid:"00000000-0000-4000-8000-000000000002"};
  const classify = (saved: DeviceRecord[], candidates: DeviceRecord[], viewer = "me") =>
    summarizeLocalPins(viewer, saved, candidates);
  it("only hints at one deterministic first device per unknown remote owner without pinning it", () => {
    const saved: DeviceRecord[] = [];
    const candidates = [b, nextId, a, a];
    expect(classify(saved, candidates)).toEqual({ firstUseDeviceIds:["a","b"], changedDeviceIds:[], pinnedDeviceIds:[], trustedDeviceIds:[] });
    expect(classify(saved, [...candidates].reverse())).toEqual(classify(saved, candidates));
    expect(saved).toEqual([]);
    expect(() => planVerifiedPins(saved, [a], new Set())).toThrow("EVERY_DEVICE_NEEDS_INDEPENDENT_VERIFICATION");
  });
  it("accepts only exact previously independently verified identities", () => {
    expect(classify([a], [a])).toEqual({ firstUseDeviceIds:[], changedDeviceIds:[], pinnedDeviceIds:["a"], trustedDeviceIds:["a"] });
    expect(planVerifiedPins([a], [a], new Set())).toEqual([]);
    expect(classify([{...a, trust:"other"} as DeviceRecord], [a]).trustedDeviceIds).toEqual([]);
    expect(classify([], [a]).trustedDeviceIds).toEqual([]);
  });
  it("recognizes changes by persistent owner even when both account UUID and device ID changed", () => {
    for (const value of [nextId, nextAccount, changed]) {
      const result = classify([a], [value]);
      expect(result.changedDeviceIds).toEqual([value.deviceId]);
      expect(result.firstUseDeviceIds).toEqual([]);
      expect(result.trustedDeviceIds).toEqual([]);
      expect(() => planVerifiedPins([a], [value], new Set())).toThrow();
    }
    expect(planVerifiedPins([a], [nextAccount], new Set([nextAccount.deviceId]))).toEqual([nextAccount]);
  });
  it("never overwrites same-ID key material or trusts a duplicate collision even with a fingerprint", () => {
    for (const value of [changed, {...a, accountUuid:nextAccount.accountUuid}, {...a, expectedOwnerId:"unrelated"}]) {
      expect(() => planVerifiedPins([a], [b,value], new Set(["a","b"]))).toThrow("NATIVE_PEER_DEVICE_KEY_CHANGED");
      expect(classify([a], [a,value]).trustedDeviceIds).toEqual([]);
      expect(classify([a], [a,value]).changedDeviceIds).toEqual(["a"]);
    }
    expect(() => planVerifiedPins([], [a,a], new Set(["a"]))).toThrow("DUPLICATE_MLS_GROUP_DEVICE");
  });
  it("cannot infer trust of another local owner's device or automatically trust an additional own device", () => {
    expect(classify([], [a], a.expectedOwnerId)).toEqual({ firstUseDeviceIds:[], changedDeviceIds:["a"], pinnedDeviceIds:[], trustedDeviceIds:[] });
    expect(classify([a], [a], "viewer-A").pinnedDeviceIds).toEqual(["a"]);
    expect(classify([], [a], "viewer-B").trustedDeviceIds).toEqual([]);
  });
});

describe("explicit first-contact selection", () => {
  it("passes the exact first-use candidate to the atomic vault without calling it independently verified", async () => {
    const device = {assertPinned: vi.fn(), confirmRosterPins: vi.fn()};
    await verifyRosterFingerprints(device, [a], {}, fingerprint, true, ["a"]);
    expect(device.assertPinned).not.toHaveBeenCalled();
    expect(device.confirmRosterPins).toHaveBeenCalledWith([a], {}, ["a"]);
  });
  it("rejects first-use outside the production reuse flow or with mismatched selections", async () => {
    const device = {assertPinned: vi.fn(), confirmRosterPins: vi.fn()};
    for (const [proof, reuse, ids] of [[{}, false, ["a"]], [{a:"key-a"}, true, ["a"]], [{}, true, ["unknown"]], [{}, true, ["a","a"]]] as const) {
      await expect(verifyRosterFingerprints(device, [a], proof, fingerprint, reuse, [...ids])).rejects.toThrow("INVALID_FIRST_CONTACT_SELECTION");
    }
    expect(device.confirmRosterPins).not.toHaveBeenCalled();
  });
});
