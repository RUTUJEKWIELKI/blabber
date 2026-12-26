import type { DeviceHandle, DeviceRecord } from "./native-dm-device.mjs";

type PinPort = Pick<DeviceHandle, "assertPinned" | "pinPeer">;

/** Check the exact identity against the local device vault. A directory
 * response or a matching device identifier alone does not establish trust. */
export async function verifiedRosterDeviceIds(device: PinPort, peers: DeviceRecord[]) {
  const results = await Promise.all(peers.map(async peer => {
    try { await device.assertPinned(peer); return { id: peer.deviceId, valid: true }; }
    catch { return { id: peer.deviceId, valid: false }; }
  }));
  const rejected = new Set(results.filter(result => !result.valid).map(result => result.id));
  return [...new Set(results.filter(result => result.valid && !rejected.has(result.id)).map(result => result.id))].sort();
}

/** Previously independently checked exact pins can be reused. All missing
 * identities still need a user-provided fingerprint. Check the full proof
 * before writing any new pin; never substitute the advertised fingerprint. */
export async function verifyRosterFingerprints(
  device: PinPort, peers: DeviceRecord[], fingerprints: Record<string, string>,
  fingerprintOf: (peer: DeviceRecord) => Promise<string>, reuse: boolean,
) {
  const ids = new Set(peers.map(peer => peer.deviceId));
  if (!fingerprints || typeof fingerprints !== "object" || ids.size !== peers.length ||
      Object.keys(fingerprints).some(id => !ids.has(id)))
    throw Error("EVERY_DEVICE_NEEDS_INDEPENDENT_VERIFICATION");
  for (const peer of peers) {
    if (!Object.hasOwn(fingerprints, peer.deviceId)) {
      if (!reuse) throw Error("EVERY_DEVICE_NEEDS_INDEPENDENT_VERIFICATION");
      await device.assertPinned(peer);
    } else if (await fingerprintOf(peer) !== fingerprints[peer.deviceId])
      throw Error("INDEPENDENT_PEER_FINGERPRINT_MISMATCH");
  }
  for (const peer of peers) {
    if (Object.hasOwn(fingerprints, peer.deviceId))
      await device.pinPeer(peer, fingerprints[peer.deviceId]!);
    else await device.assertPinned(peer);
  }
}
