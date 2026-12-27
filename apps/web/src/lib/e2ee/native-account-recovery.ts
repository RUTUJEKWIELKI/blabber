/** A portable account authorization credential, not an MLS leaf, ratchet, or message archive. */
const ec = { name: "ECDSA", namedCurve: "P-256" };
const signature = { name: "ECDSA", hash: "SHA-256" };
const prefix = "incommon-recovery-v1";
const encoder = new TextEncoder();
export const ACCOUNT_RECOVERY_MAX_BYTES = 512;
export type NativeAccountRecoveryCredential = Readonly<{publicKey: string}>;
const privateKeys = new WeakMap<NativeAccountRecoveryCredential, CryptoKey>();
const freshCredentials = new WeakSet<NativeAccountRecoveryCredential>();

const invalid = () => Error("NATIVE_RECOVERY_INVALID_KEY");
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
function decode(s: string, min: number, max: number): Uint8Array<ArrayBuffer> {
  if (!s || s.length > Math.ceil(max * 4 / 3) || !/^[A-Za-z0-9_-]+$/.test(s)) throw invalid();
  const bytes = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  if (bytes.length < min || bytes.length > max || encode(bytes) !== s) throw invalid();
  return bytes;
}
export function canonicalRecoveryPublicKey(value: string) {
  try { return value.length === 87 && decode(value, 65, 65)[0] === 4; } catch { return false; }
}
export async function importAccountRecoveryKey(text: string): Promise<NativeAccountRecoveryCredential> {
  let secret: Uint8Array<ArrayBuffer> | undefined;
  try {
    if (typeof text !== "string" || text.length > ACCOUNT_RECOVERY_MAX_BYTES) throw invalid();
    // Tolerate a single final line ending from a text editor, not surrounding prose or extra lines.
    const normalized = text.replace(/\r?\n$/, "");
    const parts = normalized.split(".");
    const [label, publicKey, encodedPrivateKey] = parts;
    if (parts.length !== 3 || label !== prefix || !publicKey || !encodedPrivateKey || !canonicalRecoveryPublicKey(publicKey)) throw invalid();
    secret = decode(encodedPrivateKey, 64, 256);
    // Browsers may accept trailing DER bytes. Require exactly one definite-length SEQUENCE;
    // curve parameters and actual key structure are validated by the Web Crypto implementation.
    if (secret[0] !== 0x30 || !((secret[1]! < 128 && 2 + secret[1]! === secret.length) ||
      (secret[1] === 0x81 && secret[2]! >= 128 && 3 + secret[2]! === secret.length))) throw invalid();
    const [priv, pub] = await Promise.all([
      crypto.subtle.importKey("pkcs8", secret, ec, false, ["sign"]),
      crypto.subtle.importKey("raw", decode(publicKey, 65, 65), ec, false, ["verify"]),
    ]);
    const nonce = crypto.getRandomValues(new Uint8Array(32));
    const probe = encoder.encode(JSON.stringify(["incommon:recovery-file-pair-check:v1", encode(nonce)]));
    if (!await crypto.subtle.verify(signature, pub, await crypto.subtle.sign(signature, priv, probe), probe)) throw invalid();
    const credential = Object.freeze({ publicKey });
    privateKeys.set(credential, priv);
    return credential;
  } catch {
    // Never expose pasted bytes or provider-specific parsing exceptions.
    throw invalid();
  } finally { secret?.fill(0); }
}

export async function generateAccountRecoveryKey() {
  // Extractable only for this one user-requested backup. The returned signing handle is not extractable.
  const key = await crypto.subtle.generateKey(ec, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key.publicKey));
  const secret = new Uint8Array(await crypto.subtle.exportKey("pkcs8", key.privateKey));
  try {
    const backup = prefix + "." + encode(raw) + "." + encode(secret);
    const credential = await importAccountRecoveryKey(backup);
    freshCredentials.add(credential);
    return { backup, credential };
  } finally { secret.fill(0); }
}

export function assertAccountRecoveryCredential(value: NativeAccountRecoveryCredential) {
  if (!privateKeys.has(value)) throw invalid();
}
export async function accountRecoveryProof(
  credential: NativeAccountRecoveryCredential, bindingKey: CryptoKey, deviceTranscript: Uint8Array<ArrayBuffer>,
) {
  const root = privateKeys.get(credential);
  if (!root || bindingKey.extractable || bindingKey.type !== "private") throw invalid();
  const inner = new TextDecoder("utf-8", {fatal:true}).decode(deviceTranscript);
  const bytes = encoder.encode(JSON.stringify(["incommon:native-account-recovery:v1", inner, credential.publicKey]));
  const [proof, bindingProof] = await Promise.all([
    crypto.subtle.sign(signature, root, bytes), crypto.subtle.sign(signature, bindingKey, bytes),
  ]);
  return { publicKey: credential.publicKey, proof: encode(new Uint8Array(proof)), bindingProof: encode(new Uint8Array(bindingProof)) };
}

export const NATIVE_RECOVERY_RESET_CONFIRMATION = "start-fresh-without-history-v1" as const;
export type NativeRecoveryResetChallenge = {
  confirmation: typeof NATIVE_RECOVERY_RESET_CONFIRMATION; origin: string; expectedOwnerId: string; accountUuid: string;
  challengeId: string; expiresAt: string; version: number; publicKey: string;
};
export function assertFreshRecoveryCredential(credential: NativeAccountRecoveryCredential) {
  if (!freshCredentials.has(credential)) throw Error("NATIVE_RECOVERY_NEW_KEY_REQUIRED");
}
export async function accountRecoveryResetProof(credential: NativeAccountRecoveryCredential, c: NativeRecoveryResetChallenge) {
  assertFreshRecoveryCredential(credential);
  if (c.confirmation !== NATIVE_RECOVERY_RESET_CONFIRMATION || c.publicKey !== credential.publicKey) throw invalid();
  const bytes = encoder.encode(JSON.stringify(["incommon:native-account-recovery-reset:v1", c.confirmation, c.origin,
    c.expectedOwnerId, c.accountUuid, c.challengeId, c.expiresAt, c.version, c.publicKey]));
  return encode(new Uint8Array(await crypto.subtle.sign(signature, privateKeys.get(credential)!, bytes)));
}
