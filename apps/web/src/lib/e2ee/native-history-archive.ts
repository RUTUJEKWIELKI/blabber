import { Decrypter, Encrypter, generateIdentity, identityToRecipient } from "age-encryption";
import { z } from "zod";

// Read-only message snapshots, not a backup of an MLS identity, leaf, OPFS
// vault, device binding key, journal or pending send. The maintained age
// implementation supplies the complete authenticated encryption file format.
export const NATIVE_HISTORY_MAX_BYTES = 512 * 1024;
export const NATIVE_HISTORY_MAX_ENCRYPTED_BYTES = NATIVE_HISTORY_MAX_BYTES + 32 * 1024;
const format = "incommon:native-history-archive:v1";
const id = z.string().min(1).max(255).regex(/^[A-Za-z0-9_-]+$/);
const deviceId = z.string().regex(/^[0-9a-f]{16}$/);
const groupId = z.string().regex(/^icmls_[0-9a-f]{32}$/);
const rosterHash = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const message = z.strictObject({
  seq: z.number().int().min(1).max(2048),
  deviceId,
  text: z.string().min(1).max(12000),
});
const thread = z.strictObject({
  conversationId: id,
  generation: z.number().int().min(1).max(8),
  groupId,
  rosterHash,
  messages: z.array(message).min(1).max(500),
}).refine(value => value.messages.every((m, i) => i === 0 || m.seq > value.messages[i - 1]!.seq));
const archive = z.strictObject({
  format: z.literal(format),
  ownerId: id,
  createdAt: z.iso.datetime(),
  threads: z.array(thread).min(1).max(8),
}).refine(value => new Set(value.threads.map(t => JSON.stringify([t.conversationId,t.generation,t.groupId,t.rosterHash]))).size === value.threads.length);
export type NativeHistoryThread = z.infer<typeof thread>;
export type NativeHistoryArchive = z.infer<typeof archive>;
export type NativeHistoryExport = { recoveryKey: string; ciphertext: Uint8Array };
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const magic = encoder.encode("age-encryption.org/v1\n");
const typedArrayName = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag)?.get;
const byteArray = (input: unknown): input is Uint8Array => ArrayBuffer.isView(input) && typedArrayName?.call(input) === "Uint8Array";
const isEncryptedArchive = (value: unknown): value is Uint8Array => byteArray(value) && value.byteLength > magic.length &&
  value.byteLength <= NATIVE_HISTORY_MAX_ENCRYPTED_BYTES && magic.every((b, i) => value[i] === b);
const keyFormat = /^AGE-SECRET-KEY-PQ-1[023456789ACDEFGHJKLMNPQRSTUVWXYZ]{58}$/;
function archiveError(): never { throw new Error("NATIVE_HISTORY_ARCHIVE_INVALID"); }

/** Export an explicitly selected, locally verified text snapshot. The caller
 * must keep the recovery key separate and never send or log it. */
export async function createNativeHistoryArchive(ownerId: string, threads: readonly NativeHistoryThread[]): Promise<NativeHistoryExport> {
  try {
    const value = archive.parse({ format, ownerId, createdAt: new Date().toISOString(), threads });
    const bytes = encoder.encode(JSON.stringify(value));
    if (bytes.length > NATIVE_HISTORY_MAX_BYTES) return archiveError();
    const recoveryKey = await generateIdentity();
    if (!keyFormat.test(recoveryKey)) return archiveError();
    const encrypter = new Encrypter();
    encrypter.addRecipient(await identityToRecipient(recoveryKey));
    const ciphertext = await encrypter.encrypt(bytes);
    if (!isEncryptedArchive(ciphertext)) return archiveError();
    return { recoveryKey, ciphertext };
  } catch { return archiveError(); }
}

/** Restore only a read-only archive for the current authenticated owner.
 * Do not pass this output to the live MLS journal or use it for signing.
 * The archive authenticates its contents to the recovery key; it does not
 * recreate original per-message MLS sender-authenticity guarantees. */
export async function openNativeHistoryArchive(ownerId: string, recoveryKey: string, ciphertext: Uint8Array): Promise<NativeHistoryArchive> {
  try {
    if (!id.safeParse(ownerId).success || !keyFormat.test(recoveryKey) || !isEncryptedArchive(ciphertext)) return archiveError();
    const decrypter = new Decrypter();
    decrypter.addIdentity(recoveryKey);
    const bytes = await decrypter.decrypt(ciphertext);
    if (!byteArray(bytes) || bytes.byteLength === 0 || bytes.byteLength > NATIVE_HISTORY_MAX_BYTES) return archiveError();
    const raw = decoder.decode(bytes);
    const parsed: unknown = JSON.parse(raw);
    if (JSON.stringify(parsed) !== raw) return archiveError();
    const value = archive.parse(parsed);
    if (value.ownerId !== ownerId) return archiveError();
    return value;
  } catch { return archiveError(); }
}
