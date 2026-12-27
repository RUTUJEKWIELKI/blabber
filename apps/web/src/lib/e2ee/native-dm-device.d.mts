import type {
  CoreCrypto,
  CoreCryptoContext,
  CredentialRef,
  ConversationId,
  KeyPackage,
  ClientId,
  WireIdentity,
  MlsTransport,
} from "@wireapp/core-crypto";
export interface DeviceRecord {
  origin: string;
  expectedOwnerId: string;
  accountUuid: string;
  deviceId: string;
  bindingPublicKey: string;
  mlsPublicKey: string;
}
import type { Scope } from "./native-dm-journal";
export interface SignedPackage {
  bytes: string;
  signature: string;
}
export interface DeviceHandle {
  identity: DeviceRecord;
  engine: CoreCrypto;
  credential: CredentialRef;
  assertPinned(peer: DeviceRecord): Promise<void>;
  inspectRosterPins(peers: DeviceRecord[]): Promise<import("./native-peer-pin-history").RosterPinSummary & { tofuEnabled?: boolean; tofuDeviceIds?: string[] }>;
  confirmRosterPins(peers: DeviceRecord[], fingerprints: Record<string, string>, firstUseDeviceIds?: string[]): Promise<void>;
  pinPeer(peer: DeviceRecord, comparedFingerprint: string): Promise<void>;
  signOperation(
    offer: unknown,
    action: string,
    conversationId: string,
    payloadDigest: string,
    protocol?: 1 | 2 | 3,
  ): Promise<string>;
  signKeyPackage(scope: Scope, asyncSetup?: "async-v1"): Promise<SignedPackage>;
  verifiedPackages(
    entries: { peer: DeviceRecord; signed: SignedPackage }[],
    scope: Scope,
  ): Promise<KeyPackage[]>;
  assertRoster(
    context: CoreCryptoContext,
    conversationId: ConversationId,
    peers: DeviceRecord[],
    capacityTier?: "wide16",
  ): Promise<void>;
}
export function base64url(bytes: Uint8Array): string;
export function decodeBytes(
  value: string,
  length?: number,
  max?: number,
): Uint8Array<ArrayBuffer>;
export function peerFingerprint(record: DeviceRecord): Promise<string>;
export function assertNativeSender(
  sender: ClientId,
  identity: WireIdentity,
  peer: DeviceRecord,
): Promise<void>;
export function withNativeDevice<T>(
  options: {
    mode: "enroll" | "check";
    resumePendingDeviceId?: string;
    recovery?: import("./native-account-recovery").NativeAccountRecoveryCredential;
    trustProfile?: "tofu-v1";
    ownerId: string;
    challenge(body: object): Promise<unknown>;
    complete(body: object): Promise<unknown>;
    transport?: MlsTransport;
  },
  action: (device: DeviceHandle) => Promise<T>,
): Promise<T>;

export function withNativeGroupDevice<T>(
  options: {
    ownerId: string;
    conversationId: string;
    challenge(body: object): Promise<unknown>;
    execute(body: object): Promise<unknown>;
    transport?: MlsTransport;
  },
  action: (device: DeviceHandle, initialStatus: unknown) => Promise<T>,
): Promise<T>;

export type NativeLocalDevice = { deviceId: string; state: "pending" | "ready"; trustProfile?: "tofu-v1" };
export function readNativeLocalDevice(ownerId: string): Promise<NativeLocalDevice | null>;
export function forgetRetiredNativeLocalDevice(
  ownerId: string,
  expectedDeviceId: string,
  verifyRetired: (deviceId: string) => Promise<boolean>,
): Promise<true>;

export const NATIVE_KEY_PACKAGE_LIFETIME_MS: number;
export const NATIVE_ASYNC_KEY_PACKAGE_LIFETIME_MS: number;
