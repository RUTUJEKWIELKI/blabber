import type { DeviceRecord } from "./native-dm-device.mjs";
import { independentlyVerified, samePinIdentity, summarizeLocalPins } from "./native-peer-pin-history";

type Pin = DeviceRecord & { trust?: string };
export const firstUseTrusted = (row: Pin) => row.trust === "tofu-v1";

/** A first-use profile is explicitly chosen on the verified local browser,
 * never inferred from the server directory or the other person's choice.
 * Exact TOFU pins are not independently verified. Existing pins/records are
 * never silently replaced or erased and a new device on a known account is
 * not a first contact, even if its account UUID or device ID is different. */
export function summarizeFirstContact(viewer: string, rows: Pin[], candidates: DeviceRecord[], enabled: boolean) {
  const strict = summarizeLocalPins(viewer, rows, candidates);
  const tofuIds: string[] = [];
  if (enabled) {
    for (const candidate of candidates) {
      const history = rows.filter(row => row.deviceId === candidate.deviceId);
      if (candidate.expectedOwnerId !== viewer && history.length > 0 && history.every(row => samePinIdentity(row, candidate) && firstUseTrusted(row)) &&
          !candidates.some(other => other.deviceId === candidate.deviceId && !samePinIdentity(other, candidate))) tofuIds.push(candidate.deviceId);
    }
  }
  const tofuDeviceIds = [...new Set(tofuIds)].sort();
  return { ...strict, tofuEnabled: enabled, tofuDeviceIds,
    trustedDeviceIds: [...new Set([...strict.trustedDeviceIds, ...tofuDeviceIds])].sort(),
    firstUseDeviceIds: enabled ? strict.firstUseDeviceIds : [],
    changedDeviceIds: strict.changedDeviceIds.filter(id => !tofuDeviceIds.includes(id)),
  };
}

/** Separate plan from persistence. Run under the owner vault lock with a
 * complete view of its prior pins; write the plan in one IDB transaction.
 * No status poll, unknown key, server claim or automatic restart calls this.
 * Manual fingerprints must have been matched against the exact records. */
export function planFirstContactPins(viewer: string, rows: Pin[], peers: DeviceRecord[], manuallyProved: Set<string>, firstUseIds: readonly string[], profileEnabled: boolean): Pin[] {
  const ids = new Set(peers.map(peer => peer.deviceId));
  const first = new Set(firstUseIds);
  if (ids.size !== peers.length || first.size !== firstUseIds.length || [...first, ...manuallyProved].some(id => !ids.has(id)))
    throw Error("UNEXPECTED_PEER_TRUST_REQUEST");
  if (first.size && !profileEnabled) throw Error("FIRST_CONTACT_POLICY_NOT_ACKNOWLEDGED");
  if ([...first].some(id => manuallyProved.has(id))) throw Error("CONFLICTING_PEER_TRUST_REQUEST");
  const writes: Pin[] = [];
  for (const peer of peers) {
    const priorSameId = rows.filter(row => row.deviceId === peer.deviceId);
    if (priorSameId.some(row => !samePinIdentity(row, peer))) throw Error("PEER_KEY_CHANGED_REVERIFICATION_REQUIRED");
    if (priorSameId.length && priorSameId.every(independentlyVerified)) continue;
    if (manuallyProved.has(peer.deviceId)) { writes.push({...peer,trust:"verified"}); continue; }
    if (priorSameId.length && profileEnabled && priorSameId.every(firstUseTrusted) && peer.expectedOwnerId !== viewer) continue;
    // A brand new account gets exactly one first-use device. Additional or
    // changed devices, including the viewer's other devices, need comparison.
    if (first.has(peer.deviceId) && profileEnabled && peer.expectedOwnerId !== viewer && !priorSameId.length &&
      !rows.some(row => row.expectedOwnerId === peer.expectedOwnerId) && peers.filter(p => p.expectedOwnerId === peer.expectedOwnerId).length === 1) {
      writes.push({...peer,trust:"tofu-v1"}); continue;
    }
    throw Error("INDEPENDENT_PEER_FINGERPRINT_COMPARISON_REQUIRED");
  }
  return writes;
}
