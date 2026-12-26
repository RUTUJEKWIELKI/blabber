import {
  MAX_NATIVE_DM_GENERATIONS,
  sameGeneration,
  type GenerationHead,
} from "./native-dm-generation";

/** This policy closes legacy writes; it is never a cryptographic activation. */
export const NATIVE_EXISTING_POLICY_ID = "private-human-v1" as const;
export type NativeRequiredLegacyPolicy = {
  policyId: typeof NATIVE_EXISTING_POLICY_ID;
  archiveClosedAt: string;
};
export type NativeRequiredLegacyArchive = NativeRequiredLegacyPolicy & {
  requiredAt: string;
  legacyUploadDrainUntil: string | null;
  predecessor: GenerationHead | null;
};
export function canonicalPolicyTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new Date(value).toISOString() === value;
  } catch {
    return false;
  }
}
function validHead(value: GenerationHead | null): boolean {
  return (
    value === null ||
    (typeof value === "object" &&
      value !== null &&
      Object.keys(value).length === 3 &&
      Number.isSafeInteger(value.generation) &&
      value.generation > 0 &&
      value.generation <= MAX_NATIVE_DM_GENERATIONS &&
      typeof value.groupId === "string" &&
      /^icmls_[a-f0-9]{32}$/.test(value.groupId) &&
      typeof value.rosterHash === "string" &&
      /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value.rosterHash))
  );
}
export function validNativeRequiredLegacyPolicy(
  value: NativeRequiredLegacyPolicy,
) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === 2 &&
    value.policyId === NATIVE_EXISTING_POLICY_ID &&
    canonicalPolicyTime(value.archiveClosedAt)
  );
}
export function validNativeRequiredLegacyArchive(
  value: NativeRequiredLegacyArchive,
) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === 5 &&
    value.policyId === NATIVE_EXISTING_POLICY_ID &&
    canonicalPolicyTime(value.archiveClosedAt) &&
    canonicalPolicyTime(value.requiredAt) &&
    value.requiredAt >= value.archiveClosedAt &&
    (value.legacyUploadDrainUntil === null ||
      canonicalPolicyTime(value.legacyUploadDrainUntil)) &&
    validHead(value.predecessor)
  );
}
export const nativeRequiredLegacyPolicy = (
  marker: NativeRequiredLegacyArchive | null,
): NativeRequiredLegacyPolicy | null =>
  marker
    ? { policyId: marker.policyId, archiveClosedAt: marker.archiveClosedAt }
    : null;
export function sameNativeRequiredLegacyPolicy(
  a: NativeRequiredLegacyPolicy | null,
  b: NativeRequiredLegacyPolicy | null,
) {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.policyId === b.policyId &&
      a.archiveClosedAt === b.archiveClosedAt)
  );
}
export function sameNativeRequiredLegacyArchive(
  a: NativeRequiredLegacyArchive,
  b: NativeRequiredLegacyArchive,
) {
  return (
    sameNativeRequiredLegacyPolicy(a, b) &&
    a.requiredAt === b.requiredAt &&
    a.legacyUploadDrainUntil === b.legacyUploadDrainUntil &&
    sameGeneration(a.predecessor, b.predecessor)
  );
}
/** The policy fence retires the highest prior native scope. It must never
 * be selected, even if a local Wire keystore still contains that group.
 * Future successors independently verify their signed request and roster. */
export function validPolicyGeneration(
  marker: NativeRequiredLegacyArchive,
  head: GenerationHead | null,
  previous: GenerationHead | null,
  state: "unrequested" | "pending" | "quarantined" | "active" | "invalidated",
) {
  const predecessor = marker.predecessor;
  if (!validHead(head) || !validHead(previous)) return false;
  if (!head) return !predecessor && !previous && state === "unrequested";
  if (predecessor) {
    if (head.generation < predecessor.generation) return false;
    if (head.generation === predecessor.generation)
      return (
        sameGeneration(head, predecessor) &&
        (state === "unrequested" || state === "invalidated")
      );
    if (
      head.groupId === predecessor.groupId ||
      head.rosterHash === predecessor.rosterHash
    )
      return false;
    if (head.generation === predecessor.generation + 1)
      return sameGeneration(previous, predecessor);
  }
  return true;
}

/** A scope already known locally while the thread had no policy marker must
 * be covered by the immutable server predecessor. A newly claimed policy
 * cannot omit or replace that scope. A full profile rollback is out of scope. */
export function policyCoversKnownPredecessor(
  marker: NativeRequiredLegacyArchive,
  known: GenerationHead | null,
) {
  if (!known) return true;
  const predecessor = marker.predecessor;
  return (
    !!predecessor &&
    predecessor.generation >= known.generation &&
    (predecessor.generation !== known.generation ||
      sameGeneration(predecessor, known))
  );
}
