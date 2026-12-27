/** Native MLS device prerequisites. Experiment only: never mounted in the application. */
import * as Wire from "@wireapp/core-crypto";
import { accountRecoveryProof, assertAccountRecoveryCredential } from "./native-account-recovery";
import { openNativeStorage } from "./native-storage-open";
import { independentlyVerified, planVerifiedPins, transactOwnerPins } from "./native-peer-pin-history";
import { firstUseTrusted, planFirstContactPins, summarizeFirstContact } from "./native-first-contact";
import { nativeHostedBuild, nativeHostedDocumentAllowed, nativeProductionDmBuild } from "./native-dm-config";


const encoder = new TextEncoder();
const dbName = "incommon-native-mls-device-v1";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hexDevice = /^[0-9a-f]{16}$/;
const suite = Wire.CipherSuite.Mls128Dhkemx25519Aes128gcmSha256Ed25519;
const ecdsa = { name: "ECDSA", hash: "SHA-256" };
// Wire 12's UniFFI Duration FFI accepts milliseconds, not seconds.
// The relay has its own shorter admission TTL; the SDK still enforces the signed lifetime.
export const NATIVE_KEY_PACKAGE_LIFETIME_MS = 60 * 60 * 1000;
// The production DM relay accepts a shorter, independently bounded lifetime.
export const NATIVE_ASYNC_KEY_PACKAGE_LIFETIME_MS = 48 * 60 * 60 * 1000;
const historyDisabled = {
  async sendCommitBundle() {
    throw Error("Commit transport not configured");
  },
  async prepareForTransport() {
    throw Error("History sharing not configured");
  },
};
const requireThat = (ok, message) => {
  if (!ok) throw Error(message);
};
const encode = (value) => encoder.encode(JSON.stringify(value));
export const base64url = (bytes) =>
  btoa(Array.from(bytes, (octet) => String.fromCharCode(octet)).join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
export function decodeBytes(value, length, max = 65536) {
  requireThat(
    typeof value === "string" &&
      value.length <= Math.ceil((max * 4) / 3) &&
      /^[A-Za-z0-9_-]+$/.test(value),
    "Invalid base64url",
  );
  const bytes = Uint8Array.from(
    atob(value.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
  requireThat(
    bytes.length <= max &&
      (length === undefined || bytes.length === length) &&
      base64url(bytes) === value,
    "Invalid base64url",
  );
  return bytes;
}
const digest = async (bytes) =>
  base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
async function mlsThumbprint(mlsPublicKey) {
  decodeBytes(mlsPublicKey, 32);
  // RFC 7638 canonical members and RFC 8037 Ed25519 public key representation.
  const jwk = { crv: "Ed25519", kty: "OKP", x: mlsPublicKey };
  return digest(encoder.encode(JSON.stringify(jwk)));
}
const validateOwner = (value) =>
  requireThat(
    typeof value === "string" && value.length > 0 && value.length <= 255,
    "Invalid owner",
  );
function validateBinding(record) {
  validateOwner(record.expectedOwnerId);
  requireThat(
    record.origin === location.origin &&
      uuidPattern.test(record.accountUuid) &&
      hexDevice.test(record.deviceId),
    "Device identity mismatch",
  );
  const binding = decodeBytes(record.bindingPublicKey, 65);
  requireThat(binding[0] === 4, "Invalid P-256 public key");
  decodeBytes(record.mlsPublicKey, 32);
}
const identityFields = [
  "origin",
  "expectedOwnerId",
  "accountUuid",
  "deviceId",
  "bindingPublicKey",
  "mlsPublicKey",
];
function plainIdentity(record) {
  return Object.fromEntries(
    identityFields.map((field) => [field, record[field]]),
  );
}
function identityEquals(a, b) {
  return identityFields.every((field) => a[field] === b[field]);
}
const storageId = (record) => [
  record.origin,
  record.expectedOwnerId,
  record.accountUuid,
  record.deviceId,
];
const aad = (record) =>
  encode(["incommon:native-mls-local-keystore:v1", ...storageId(record)]);
const pinId = (record) => JSON.stringify(storageId(record));
function validateChallenge(
  challenge,
  ownerId,
  operation,
  bindingPublicKey,
  local,
) {
  requireThat(
    challenge &&
      challenge.operation === operation &&
      challenge.expectedOwnerId === ownerId &&
      challenge.origin === location.origin &&
      challenge.bindingPublicKey === bindingPublicKey,
    "Challenge scope mismatch",
  );
  requireThat(
    uuidPattern.test(challenge.accountUuid) &&
      hexDevice.test(challenge.deviceId),
    "Invalid device challenge",
  );
  decodeBytes(challenge.challengeId, 32);
  const expires = new Date(challenge.expiresAt);
  requireThat(
    Number.isFinite(expires.getTime()) &&
      expires.toISOString() === challenge.expiresAt &&
      expires.getTime() > Date.now() &&
      expires.getTime() - Date.now() <= 3 * 60 * 1000,
    "Challenge expired or invalid",
  );
  if (local)
    requireThat(
      challenge.accountUuid === local.accountUuid &&
        challenge.deviceId === local.deviceId,
      "Challenge device mismatch",
    );
}
function challengeTranscript(challenge, mlsPublicKey) {
  return encode([
    "incommon:native-mls-device:v1",
    challenge.operation,
    challenge.origin,
    challenge.expectedOwnerId,
    challenge.challengeId,
    challenge.deviceId,
    challenge.accountUuid,
    challenge.expiresAt,
    challenge.bindingPublicKey,
    mlsPublicKey,
  ]);
}
async function sign(privateKey, bytes) {
  return base64url(
    new Uint8Array(await crypto.subtle.sign(ecdsa, privateKey, bytes)),
  );
}
function openVault() {
  return openNativeStorage(dbName, 1, (db) => {
    db.createObjectStore("devices");
    db.createObjectStore("pins");
  }, "Local device vault unavailable", "NATIVE_DEVICE_OTHER_TAB");
}
function vaultOp(db, store, operation, key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      store,
      operation === "get" ? "readonly" : "readwrite",
    );
    const objectStore = tx.objectStore(store);
    const request =
      operation === "get"
        ? objectStore.get(key)
        : objectStore[operation](value, key);
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = tx.onabort = () =>
      reject(Error("Local vault transaction failed"));
  });
}
async function newLocalKeys(record) {
  const wrapKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const wrapped = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad(record) },
      wrapKey,
      keyBytes,
    );
    return { wrapKey, wrapped, iv };
  } finally {
    keyBytes.fill(0);
  }
}
async function unwrapLocalKey(record) {
  requireThat(
    record.wrapKey instanceof CryptoKey && !record.wrapKey.extractable,
    "Invalid local wrapping key",
  );
  const key = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: record.iv, additionalData: aad(record) },
      record.wrapKey,
      record.wrapped,
    ),
  );
  requireThat(key.length === 32, "Invalid local key");
  return key;
}
const wireId = async (record) =>
  Wire.ClientId.create(
    await Wire.Uuid.create(record.accountUuid),
    await Wire.DeviceId.fromHexString(record.deviceId),
    new URL(record.origin).hostname,
  );
const wireLeaf = async (id) => {
  const part = await id.deserialize();
  return {
    accountUuid: await part.userId.asyncToString(),
    deviceId: await part.deviceId.toHexString(),
    domain: part.domain,
  };
};
const wireLeafKey = (leaf) =>
  `${leaf.accountUuid}/${leaf.deviceId}@${leaf.domain}`;
const leafKey = (record) =>
  wireLeafKey({
    accountUuid: record.accountUuid,
    deviceId: record.deviceId,
    domain: new URL(record.origin).hostname,
  });
let wasm;
async function openEngine(record, initial, transport) {
  wasm ??= Wire.initWasmModule({ onFatal: async () => {} });
  await wasm;
  const raw = await unwrapLocalKey(record);
  let db, engine;
  try {
    const name = "incommon-native-" + (await digest(aad(record)));
    const key = await Wire.DatabaseKey.create(raw);
    try {
      db = await Wire.Database.open(name, key);
    } finally {
      key.uniffiDestroy();
    }
    engine = await Wire.CoreCrypto.new(db);
    const id = await wireId(record);
    await engine.transaction((ctx) => ctx.mlsInit(id, transport));
    const existing = await engine.getCredentials();
    const credential = await engine.transaction(async (ctx) => {
      if (initial) {
        requireThat(existing.length === 0, "Device keystore already exists");
        return ctx.addCredential(await Wire.Credential.basic(suite, id));
      }
      requireThat(
        existing.length === 1,
        "Local credential missing or ambiguous; recovery required",
      );
      const found = existing[0];
      requireThat(
        (await found.type()) === Wire.CredentialType.Basic &&
          (await found.cipherSuite()) === suite &&
          (await found.signatureScheme()) === Wire.SignatureScheme.Ed25519 &&
          wireLeafKey(await wireLeaf(await found.clientId())) ===
            leafKey(record),
        "Local credential identity mismatch",
      );
      return found;
    });
    const mlsPublicKey = base64url(await engine.publicKey(credential));
    decodeBytes(mlsPublicKey, 32);
    if (!initial)
      requireThat(
        mlsPublicKey === record.mlsPublicKey,
        "Local MLS signing key changed",
      );
    return { db, engine, credential, mlsPublicKey };
  } catch (error) {
    engine?.uniffiDestroy();
    db?.uniffiDestroy();
    throw error;
  } finally {
    raw.fill(0);
  }
}
function completionMatches(result, record) {
  requireThat(
    result?.bindingAuthenticated === true &&
      result.credentialState === "candidate" &&
      result.accountUuid === record.accountUuid &&
      result.deviceId === record.deviceId &&
      result.mlsPublicKey === record.mlsPublicKey,
    "Enrollment not acknowledged",
  );
}
/**
 * The callbacks must use the authenticated application's same-origin/session-bound API.
 * `enroll` needs explicit user intent. `check` never silently provisions or resets a lost device.
 * The lock covers the entire callback; do not retain/use the engine or callbacks afterwards.
 */
async function signScopedOperation(record, offer, action, conversationId, payloadDigest, protocol) {
  const ownerId = record.expectedOwnerId;
  requireThat(
    offer &&
      offer.action === action &&
      offer.origin === record.origin &&
      offer.expectedOwnerId === ownerId &&
      offer.deviceId === record.deviceId &&
      offer.conversationId === conversationId &&
      offer.payloadDigest === payloadDigest,
    "Native operation challenge mismatch",
  );
  decodeBytes(offer.challengeId, 32);
  decodeBytes(payloadDigest, 32);
  const expires = new Date(offer.expiresAt);
  requireThat(
    Number.isFinite(expires.getTime()) &&
      expires.toISOString() === offer.expiresAt &&
      expires.getTime() > Date.now() &&
      expires.getTime() - Date.now() <= 3 * 60 * 1000,
    "Native operation challenge expired",
  );
  const transcript = encode([
    protocol === 3 ? "incommon:native-mls-operation:v3" : protocol === 2
      ? "incommon:native-mls-operation:v2"
      : "incommon:native-mls-operation:v1",
    action,
    record.origin,
    ownerId,
    offer.challengeId,
    record.deviceId,
    conversationId,
    offer.expiresAt,
    payloadDigest,
  ]);
  return sign(record.bindingKey, transcript);
}
/** V3 status already proves possession of this exact live device in the selected
 * authenticated conversation. It replaces only the redundant standalone check,
 * never enrollment, device management or V1/V2 authentication. */
export function withNativeGroupDevice({ ownerId, conversationId, challenge, execute, transport }, use) {
  requireThat(typeof conversationId === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(conversationId), "Invalid conversation");
  return withNativeDeviceInternal(
    { mode: "scoped-v3", ownerId, conversationId, challenge, complete: execute, transport },
    use,
  );
}
export function withNativeDevice(options, use) {
  requireThat(options.mode === "enroll" || options.mode === "check", "Invalid device operation");
  return withNativeDeviceInternal(options, use);
}
async function withNativeDeviceInternal(
  { mode, ownerId, conversationId, challenge, complete, recovery, trustProfile, resumePendingDeviceId, transport = historyDisabled },
  use,
) {
  validateOwner(ownerId);
  if (resumePendingDeviceId !== undefined) requireThat(
    mode === "check" && !recovery && !trustProfile && nativeProductionDmBuild &&
      nativeHostedDocumentAllowed() && typeof resumePendingDeviceId === "string" && hexDevice.test(resumePendingDeviceId),
    "Pending device recovery unavailable",
  );
  if (recovery !== undefined) assertAccountRecoveryCredential(recovery);
  if (trustProfile !== undefined) requireThat(
    trustProfile === "tofu-v1" && mode !== "scoped-v3" && nativeProductionDmBuild && nativeHostedDocumentAllowed(),
    "NATIVE_DEVICE_TRUST_PROFILE_UNAVAILABLE",
  );
  // A controlled or SPA-routed ordinary document is never a hosted key
  // enrollment/ratchet endpoint, even if a stale lazy chunk invokes it.
  requireThat(!nativeHostedBuild || nativeHostedDocumentAllowed(), "Native hosted document unavailable");
  requireThat(
    mode === "enroll" || mode === "check" || mode === "scoped-v3",
    "Invalid device operation",
  );
  requireThat(
    globalThis.isSecureContext &&
      navigator.locks?.request &&
      globalThis.indexedDB,
    "Secure local storage and single-writer locks required",
  );
  // Wire's worker may retain its OPFS handle until the tab exits. A new tab can fail closed opening storage even after this logical lock is released; never recreate a key to work around an OPFS lock.
  const noHistoryTransport = {
    sendCommitBundle: (bundle) => transport.sendCommitBundle(bundle),
    prepareForTransport: historyDisabled.prepareForTransport,
  };
  return navigator.locks.request(
    dbName + ":" + ownerId,
    { ifAvailable: true },
    async (lock) => {
      requireThat(lock, "NATIVE_DEVICE_OTHER_TAB");
      requireThat(!nativeHostedBuild || nativeHostedDocumentAllowed(), "Native hosted document unavailable");
      // Also guard older conversation enrollment entry points. Never leave a new
      // pending device behind merely because a pasted key belongs to another account.
      if ((mode === "enroll" && nativeProductionDmBuild) || recovery) {
        const { validateNativeRecoverySetup } = await import("./native-device-management");
        await validateNativeRecoverySetup(ownerId, mode, recovery);
      }
      const vault = await openVault();
      let handle;
      let initialStatus;
      try {
        let record = await vaultOp(vault, "devices", "get", ownerId);
        if (mode === "enroll") {
          requireThat(
            !record,
            "Existing or pending local device; explicit recovery required",
          );
          const binding = await crypto.subtle.generateKey(
            { name: "ECDSA", namedCurve: "P-256" },
            false,
            ["sign", "verify"],
          );
          const bindingPublicKey = base64url(
            new Uint8Array(
              await crypto.subtle.exportKey("raw", binding.publicKey),
            ),
          );
          const offer = await challenge({
            expectedOwnerId: ownerId,
            operation: "enroll",
            bindingPublicKey,
          });
          validateChallenge(offer, ownerId, mode, bindingPublicKey);
          record = {
            origin: offer.origin,
            expectedOwnerId: ownerId,
            accountUuid: offer.accountUuid,
            deviceId: offer.deviceId,
            bindingPublicKey,
            bindingKey: binding.privateKey,
            state: "pending",
          };
          Object.assign(record, await newLocalKeys(record));
          // Persist pending before creating credentials; interrupted enrollment cannot be retried with a fresh signing key under the same id.
          await vaultOp(vault, "devices", "add", ownerId, record);
          handle = await openEngine(record, true, noHistoryTransport);
          record.mlsPublicKey = handle.mlsPublicKey;
          validateBinding(record);
          await vaultOp(vault, "devices", "put", ownerId, record);
          validateChallenge(offer, ownerId, mode, bindingPublicKey, record);
          const response = await complete({
            expectedOwnerId: ownerId,
            challengeId: offer.challengeId,
            signature: await sign(
              record.bindingKey,
              challengeTranscript(offer, record.mlsPublicKey),
            ),
            mlsPublicKey: record.mlsPublicKey,
            ...(recovery && { recovery: await accountRecoveryProof(recovery, record.bindingKey, challengeTranscript(offer, record.mlsPublicKey)) }),
          });
          completionMatches(response, record);
          record.state = "ready";
          await vaultOp(vault, "devices", "put", ownerId, record);
        } else {
          // A lost completion response can leave the exact, already registered
          // device marked pending locally. Only an explicit repair of that ID
          // may check its possession; a normal check or scoped send never can.
          const resuming = resumePendingDeviceId !== undefined;
          requireThat(
            resuming ? record?.state === "pending" && record.deviceId === resumePendingDeviceId : record?.state === "ready",
            "Local device missing or incomplete; explicit recovery required",
          );
          validateBinding(record);
          requireThat(
            record.expectedOwnerId === ownerId &&
              record.bindingKey instanceof CryptoKey &&
              !record.bindingKey.extractable,
            "Local device owner mismatch",
          );
          if (mode === "scoped-v3") {
            const payload = "{}";
            const payloadDigest = await digest(encoder.encode(payload));
            const selectors = {
              expectedOwnerId: ownerId,
              deviceId: record.deviceId,
              conversationId,
              action: "status",
              payloadDigest,
            };
            const offer = await challenge(selectors);
            const signature = await signScopedOperation(record, offer, "status", conversationId, payloadDigest, 3);
            initialStatus = await complete({ ...selectors, challengeId: offer.challengeId, signature, payload });
            requireThat(
              initialStatus?.conversationId === conversationId &&
                initialStatus.caller &&
                identityEquals(initialStatus.caller, record),
              "Scoped live device acknowledgement mismatch",
            );
          } else {
            const offer = await challenge({
              expectedOwnerId: ownerId,
              operation: "check",
              deviceId: record.deviceId,
            });
            validateChallenge(
              offer,
              ownerId,
              mode,
              record.bindingPublicKey,
              record,
            );
            const response = await complete({
              expectedOwnerId: ownerId,
              challengeId: offer.challengeId,
              signature: await sign(
                record.bindingKey,
                challengeTranscript(offer, record.mlsPublicKey),
              ),
              ...(recovery && { recovery: await accountRecoveryProof(recovery, record.bindingKey, challengeTranscript(offer, record.mlsPublicKey)) }),
            });
            completionMatches(response, record);
          }
          handle = await openEngine(record, false, noHistoryTransport);
          if (resuming) {
            // The server accepted a fresh check of the binding key and exact
            // MLS public key; the existing local engine also proved it has the
            // same credential. Never create a key, replay enrollment or copy
            // first-contact trust as part of this local acknowledgment.
            requireThat(nativeHostedDocumentAllowed(), "Native hosted document unavailable");
            await vaultOp(vault, "devices", "put", ownerId, { ...record, state: "ready" });
          }
        }
        // This records a policy choice, NOT a verified contact. Bind it only
        // to the proven local device; a response, refresh or import cannot opt in.
        if (trustProfile === "tofu-v1" && record.trustProfile !== trustProfile) {
          requireThat(record.state === "ready" && record.expectedOwnerId === ownerId &&
            nativeProductionDmBuild && nativeHostedDocumentAllowed(), "NATIVE_DEVICE_TRUST_PROFILE_UNAVAILABLE");
          record.trustProfile = trustProfile;
          await vaultOp(vault, "devices", "put", ownerId, record);
        }
        // The alternative local trust policy exists only for ordinary hosted V3
        // conversations, after explicit onboarding and fresh device possession.
        // Strict nonproduction/legacy operations keep independent verification.
        const firstContactEnabled = mode === "scoped-v3" && nativeProductionDmBuild &&
          nativeHostedDocumentAllowed() && record.trustProfile === "tofu-v1";
        let open = true;
        const ensureOpen = () => requireThat(open, "Device closed");
        try {
          return await use({
            identity: plainIdentity(record),
            // Only native DM orchestration may use this handle; it must verify the exact pinned roster in each content transaction.
            engine: handle.engine,
            credential: handle.credential,
            async inspectRosterPins(peers) {
              ensureOpen();
              peers.forEach(validateBinding);
              return summarizeFirstContact(ownerId, await readOwnerPinHistory(vault, ownerId), peers, firstContactEnabled);
            },
            async confirmRosterPins(peers, fingerprints, firstUseDeviceIds = []) {
              ensureOpen();
              return confirmRosterPins(vault, ownerId, peers, fingerprints, firstUseDeviceIds, firstContactEnabled);
            },
            async assertPinned(peer) {
              ensureOpen();
              await requirePin(vault, ownerId, peer, firstContactEnabled);
            },
            async signOperation(
              offer,
              action,
              conversationId,
              payloadDigest,
              protocol = 1,
            ) {
              ensureOpen();
              return signScopedOperation(record, offer, action, conversationId, payloadDigest, protocol);
            },
            async signKeyPackage(scope, asyncSetup) {
              ensureOpen();
              requireThat(asyncSetup === undefined || (asyncSetup === "async-v1" && scope?.protocol === 3), "Unsupported MLS KeyPackage lifetime");
              // bounded package lifetime; no history-shared clients.
              const kp = await handle.engine.transaction((ctx) =>
                ctx.generateKeyPackage(handle.credential, asyncSetup === "async-v1" ? NATIVE_ASYNC_KEY_PACKAGE_LIFETIME_MS : NATIVE_KEY_PACKAGE_LIFETIME_MS),
              );
              const ref = await kp.ref();
              requireThat(
                (await ref.isValid()) &&
                  (await ref.credentialType()) === Wire.CredentialType.Basic &&
                  (await ref.cipherSuite()) === suite &&
                  (await ref.signatureScheme()) ===
                    Wire.SignatureScheme.Ed25519,
                "Unsupported local MLS KeyPackage",
              );
              const bytes = base64url(await kp.serialize());
              const signature = await sign(
                record.bindingKey,
                packageTranscript(record, bytes, scope),
              );
              ensureOpen();
              return { bytes, signature };
            },
            async pinPeer(peer, comparedFingerprint) {
              ensureOpen();
              await pinPeer(vault, ownerId, peer, comparedFingerprint);
            },
            async verifiedPackages(entries, scope) {
              ensureOpen();
              return Promise.all(
                entries.map((entry) =>
                  verifiedPackage(
                    vault,
                    ownerId,
                    entry.peer,
                    entry.signed,
                    scope,
                    firstContactEnabled,
                  ),
                ),
              );
            },
            async assertRoster(context, conversationId, peers, capacityTier) {
              ensureOpen();
              return assertRoster(
                vault,
                ownerId,
                record,
                context,
                conversationId,
                peers,
                capacityTier,
                firstContactEnabled,
              );
            },
          }, initialStatus);
        } finally {
          open = false;
        }
      } finally {
        handle?.credential.uniffiDestroy();
        handle?.engine.uniffiDestroy();
        handle?.db.uniffiDestroy();
        vault.close();
      }
    },
  );
}
function packageTranscript(record, bytes, scope) {
  validateBinding(record);
  decodeBytes(bytes);
  return encode([
    scope.protocol === 3 ? "incommon:native-mls-dm-keypackage:v3" : scope.protocol === 2
      ? "incommon:native-mls-dm-keypackage:v2"
      : "incommon:native-mls-dm-keypackage:v1",
    ...identityFields.map((field) => record[field]),
    scope.conversationId,
    scope.groupId,
    scope.generation,
    scope.rosterHash,
    bytes,
  ]);
}
/** Fingerprint to compare over an independent channel, not the same server directory. */
export async function peerFingerprint(record) {
  validateBinding(record);
  return digest(
    encode([
      "incommon:native-mls-peer-pin:v1",
      ...identityFields.map((field) => record[field]),
    ]),
  );
}
/** Scan only this signed-in account's pins. One owner lock and one IndexedDB
 * transaction cover the historical check and *all* roster writes. No polling
 * path creates pins. IndexedDB rolls back the full batch on a failed write. */
function withOwnerPins(vault, ownerId, mode, action) {
  return transactOwnerPins(vault, ownerId, mode, validateBinding, action);
}
// A vault handle is private to one owner-locked operation. Read its history
// once, not once per package, approval, content envelope or member.
const pinSnapshots = new WeakMap();
function readOwnerPinHistory(vault, ownerId) {
  const cached = pinSnapshots.get(vault);
  if (cached?.ownerId === ownerId) return cached.rows;
  const rows = withOwnerPins(vault, ownerId, "readonly", history => history);
  pinSnapshots.set(vault, { ownerId, rows });
  return rows;
}
async function confirmRosterPins(vault, ownerId, peers, fingerprints, firstUseDeviceIds = [], firstContactEnabled = false) {
  const ids = new Set(peers.map(peer => peer.deviceId));
  requireThat(ids.size === peers.length && fingerprints && typeof fingerprints === "object" &&
    Object.keys(fingerprints).every(id => ids.has(id)), "Unexpected peer fingerprint");
  const proved = new Set();
  for (const peer of peers) {
    validateBinding(peer);
    if (Object.hasOwn(fingerprints, peer.deviceId)) {
      requireThat(await peerFingerprint(peer) === fingerprints[peer.deviceId], "Independent peer fingerprint comparison required");
      proved.add(peer.deviceId);
    }
  }
  await withOwnerPins(vault, ownerId, "readwrite", (rows, store) => {
    const writes = firstContactEnabled || firstUseDeviceIds.length
      ? planFirstContactPins(ownerId, rows, peers, proved, firstUseDeviceIds, firstContactEnabled)
      : planVerifiedPins(rows, peers, proved).map(record => ({ ...record, trust: "verified" }));
    for (const record of writes) {
      store.put({ ...plainIdentity(record), trust: record.trust }, [ownerId, pinId(record)]);
    }
  });
  pinSnapshots.delete(vault);
}
async function pinPeer(vault, ownerId, record, comparedFingerprint) {
  await confirmRosterPins(vault, ownerId, [record], { [record.deviceId]: comparedFingerprint });
}
async function requirePin(vault, ownerId, record, firstContactEnabled = false) {
  validateBinding(record);
  const history = (await readOwnerPinHistory(vault, ownerId)).filter(row => row.deviceId === record.deviceId);
  const pin = history[0];
  requireThat(
    pin && history.every(row => (independentlyVerified(row) || firstContactEnabled && firstUseTrusted(row)) && identityEquals(row, record)),
    "Unverified or changed peer key",
  );
  return pin;
}
async function verifiedPackage(vault, ownerId, peer, signed, scope, firstContactEnabled = false) {
  const pin = await requirePin(vault, ownerId, peer, firstContactEnabled);
  const pub = await crypto.subtle.importKey(
    "raw",
    decodeBytes(pin.bindingPublicKey, 65),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  requireThat(
    await crypto.subtle.verify(
      ecdsa,
      pub,
      decodeBytes(signed.signature, 64),
      packageTranscript(pin, signed.bytes, scope),
    ),
    "KeyPackage binding signature invalid",
  );
  // Wire refuses ref() for externally deserialized packages. The signed binding proves approved source bytes, not internal MLS fields. Wire's normal add processing validates protocol key packages; independently inspect the actual resulting identities before any application content. This remains a release gate.
  return Wire.KeyPackage.create(decodeBytes(signed.bytes));
}
async function assertRoster(vault, ownerId, self, context, id, peers, capacityTier, firstContactEnabled = false) {
  requireThat(capacityTier === undefined || capacityTier === "wide16", "Invalid capacity");
  requireThat(Array.isArray(peers) && peers.length <= (capacityTier === "wide16" ? 15 : 7), "Invalid roster");
  const expected = [
    plainIdentity(self),
    ...(await Promise.all(
      peers.map((peer) => requirePin(vault, ownerId, peer, firstContactEnabled)),
    )),
  ];
  const known = new Map();
  for (const record of expected) {
    const key = leafKey(record);
    requireThat(!known.has(key), "Duplicate MLS leaf");
    known.set(key, await mlsThumbprint(record.mlsPublicKey));
  }
  requireThat(
    (await context.conversationCipherSuite(id)) === suite,
    "Unexpected MLS ciphersuite",
  );
  const ids = await context.getClientIds(id);
  requireThat(ids.length === known.size, "MLS roster count mismatch");
  const identities = await context.getDeviceIdentities(id, ids);
  requireThat(identities.length === known.size, "MLS identity count mismatch");
  for (const identity of identities) {
    requireThat(
      identity.clientId &&
        identity.credentialType === Wire.CredentialType.Basic &&
        identity.status === Wire.DeviceStatus.Valid,
      "Unsupported MLS credential",
    );
    const key = wireLeafKey(await wireLeaf(identity.clientId));
    requireThat(
      known.get(key) === identity.thumbprint,
      "MLS signing credential or roster mismatch",
    );
    known.delete(key);
  }
  requireThat(known.size === 0, "Missing MLS leaf");
}

// Actual identity extracted from the authenticated MLS application message. Never use outer transport labels alone.
export async function assertNativeSender(sender, identity, peer) {
  validateBinding(peer);
  requireThat(
    sender &&
      identity?.clientId &&
      identity.credentialType === Wire.CredentialType.Basic &&
      identity.status === Wire.DeviceStatus.Valid,
    "Native MLS sender credential missing",
  );
  requireThat(
    wireLeafKey(await wireLeaf(sender)) === leafKey(peer) &&
      wireLeafKey(await wireLeaf(identity.clientId)) === leafKey(peer) &&
      identity.thumbprint === (await mlsThumbprint(peer.mlsPublicKey)),
    "Native MLS sender identity mismatch",
  );
}

/** Only local metadata, never a private key, credential, or trust verdict. */
async function withLocalDeviceVault(ownerId, action) {
  validateOwner(ownerId);
  requireThat(!nativeHostedBuild || nativeHostedDocumentAllowed(), "Native hosted document unavailable");
  requireThat(globalThis.isSecureContext && navigator.locks?.request && globalThis.indexedDB &&
    navigator.serviceWorker && !navigator.serviceWorker.controller, "Native device storage unavailable");
  return navigator.locks.request(dbName + ":" + ownerId, { ifAvailable: true }, async (lock) => {
    requireThat(lock, "NATIVE_DEVICE_OTHER_TAB");
    requireThat(!nativeHostedBuild || nativeHostedDocumentAllowed(), "Native hosted document unavailable");
    const vault = await openVault();
    try {
      const record = await vaultOp(vault, "devices", "get", ownerId);
      if (record) requireThat(record.expectedOwnerId === ownerId && record.origin === location.origin &&
        uuidPattern.test(record.accountUuid) && hexDevice.test(record.deviceId) &&
        ["pending", "ready"].includes(record.state), "Local device identity mismatch");
      return await action(vault, record);
    } finally { vault.close(); }
  });
}

export function readNativeLocalDevice(ownerId) {
  return withLocalDeviceVault(ownerId, async (_vault, record) => record
    ? { deviceId: record.deviceId, state: record.state, ...(record.trustProfile === "tofu-v1" && { trustProfile: "tofu-v1" }) }
    : null);
}

/** Explicit reset only. The caller must freshly check the authenticated owner
 * inventory while this same account/device lock is held. Never silently
 * remove local keys on a failed check, rotate an active device, or export the
 * old leaf. Old encrypted files/caches and participant copies are not erased. */
export function forgetRetiredNativeLocalDevice(ownerId, expectedDeviceId, verifyRetired) {
  requireThat(hexDevice.test(expectedDeviceId) && typeof verifyRetired === "function", "Invalid local reset");
  return withLocalDeviceVault(ownerId, async (vault, record) => {
    requireThat(record?.deviceId === expectedDeviceId, "Local device changed");
    requireThat(await verifyRetired(expectedDeviceId) === true, "Device retirement not confirmed");
    requireThat(!navigator.serviceWorker?.controller, "Native device storage unavailable");
    // Forget only this viewer's retired device secret. Public contact pins
    // are account-scoped, not device-scoped; keeping them prevents a replaced
    // local browser identity from silently re-trusting a changed peer.
    await new Promise((resolve, reject) => {
      const tx = vault.transaction("devices", "readwrite");
      tx.objectStore("devices").delete(ownerId);
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(Error("Local reset transaction failed"));
    });
    return true;
  });
}
