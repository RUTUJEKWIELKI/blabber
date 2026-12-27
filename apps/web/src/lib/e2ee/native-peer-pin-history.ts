import type { DeviceRecord } from "./native-dm-device.mjs";

type SavedPin = DeviceRecord & { trust?: string };
const fields = ["origin", "expectedOwnerId", "accountUuid", "deviceId", "bindingPublicKey", "mlsPublicKey"] as const;
export const samePinIdentity = (a: DeviceRecord, b: DeviceRecord) => fields.every(field => a[field] === b[field]);
/** Legacy rows were written only after an independent fingerprint comparison. */
export const independentlyVerified = (row: SavedPin) => row.trust === undefined || row.trust === "verified";
export type RosterPinSummary = {
  pinnedDeviceIds: string[];
  trustedDeviceIds: string[];
  /** Display hint only; never authorizes a request, consent, or send. */
  firstUseDeviceIds: string[];
  changedDeviceIds: string[];
};
export const noRosterPins = (): RosterPinSummary => ({
  pinnedDeviceIds: [], trustedDeviceIds: [], firstUseDeviceIds: [], changedDeviceIds: [],
});

/** Rows must come from the *viewer's* owner-bounded local transaction. Checking
 * just the advertised account UUID or device id would make replacements look new. */
export function summarizeLocalPins(viewerId: string, rows: SavedPin[], candidates: DeviceRecord[]): RosterPinSummary {
  const output = noRosterPins();
  const byId = new Map<string, DeviceRecord>();
  const ambiguous = new Set<string>();
  for (const candidate of candidates) {
    const other = byId.get(candidate.deviceId);
    if (other && !samePinIdentity(other, candidate)) ambiguous.add(candidate.deviceId);
    else byId.set(candidate.deviceId, candidate);
  }
  const knownOwners = new Set(rows.map(row => row.expectedOwnerId));
  const historyById = new Map<string, SavedPin[]>();
  for (const row of rows) {
    const bucket = historyById.get(row.deviceId);
    if (bucket) bucket.push(row); else historyById.set(row.deviceId, [row]);
  }
  const seenNewOwners = new Set<string>();
  for (const id of [...byId.keys()].sort()) {
    const peer = byId.get(id)!;
    const history = historyById.get(id) ?? [];
    if (ambiguous.has(id) || history.some(row => !samePinIdentity(row, peer))) {
      output.changedDeviceIds.push(id);
    } else if (history.length > 0 && history.every(independentlyVerified)) {
      output.pinnedDeviceIds.push(id);
      output.trustedDeviceIds.push(id);
    } else if (knownOwners.has(peer.expectedOwnerId) || peer.expectedOwnerId === viewerId) {
      output.changedDeviceIds.push(id);
    } else if (!seenNewOwners.has(peer.expectedOwnerId)) {
      seenNewOwners.add(peer.expectedOwnerId);
      output.firstUseDeviceIds.push(id);
    }
  }
  return output;
}

/** Never replace conflicting material under an existing id, even with a
 * different account UUID (and therefore a different IndexedDB primary key).
 * Additional/new device IDs still need a separately compared fingerprint. */
export function planVerifiedPins(rows: SavedPin[], peers: DeviceRecord[], proved: Set<string>) {
  if (new Set(peers.map(peer => peer.deviceId)).size !== peers.length)
    throw Error("DUPLICATE_MLS_GROUP_DEVICE");
  const writes: DeviceRecord[] = [];
  for (const peer of peers) {
    const existing = rows.filter(row => row.deviceId === peer.deviceId);
    if (existing.some(row => !samePinIdentity(row, peer))) throw Error("NATIVE_PEER_DEVICE_KEY_CHANGED");
    if (existing.length && existing.every(independentlyVerified)) continue;
    if (!proved.has(peer.deviceId)) throw Error("EVERY_DEVICE_NEEDS_INDEPENDENT_VERIFICATION");
    writes.push(peer);
  }
  return writes;
}

/** One authenticated viewer and one transaction, including all writes. The
 * callback is synchronous: finish external proof validation before calling. */
export function transactOwnerPins<T>(
  vault: IDBDatabase, ownerId: string, mode: "readonly" | "readwrite",
  validate: (row: SavedPin) => void, action: (rows: SavedPin[], store: IDBObjectStore) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = vault.transaction("pins", mode);
    const store = tx.objectStore("pins");
    const query = store.getAll(IDBKeyRange.bound([ownerId, ""], [ownerId, "\uffff"]));
    let result: T;
    let failure: unknown;
    query.onsuccess = () => {
      try {
        const rows: SavedPin[] = query.result;
        rows.forEach(validate);
        result = action(rows, store);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = tx.onabort = () => reject(failure ?? Error("NATIVE_PEER_VAULT_TRANSACTION_FAILED"));
  });
}
