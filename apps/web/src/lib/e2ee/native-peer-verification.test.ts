import { describe, expect, it, vi } from "vitest";
import type { DeviceRecord } from "./native-dm-device.mjs";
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
  return {
    assertPinned: vi.fn(async (value: DeviceRecord) => {
      if (JSON.stringify(local.get(value.deviceId)) !== JSON.stringify(value)) throw Error("not pinned");
    }),
    pinPeer: vi.fn(async (value: DeviceRecord) => {
      const current = local.get(value.deviceId);
      if (current && JSON.stringify(current) !== JSON.stringify(value)) throw Error("changed");
      local.set(value.deviceId, value);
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
