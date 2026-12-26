/** Local high-water mark for a generation-changing MLS group experiment.
 * The delivery service may not roll a device back to a previously observed
 * group. A missing successor chain or conflicting head blocks this device;
 * neither an old journal nor a new implicitly-created group is a recovery path.
 */
import {
  MAX_NATIVE_DM_GENERATIONS,
  sameGeneration,
  type GenerationHead,
} from "./native-dm-generation";
import {
  sameNativeRequiredLegacyPolicy,
  validNativeRequiredLegacyPolicy,
  type NativeRequiredLegacyPolicy,
} from "./native-legacy-policy";
// The legacy tier is a wire contract. Never infer expanded capacity solely
// from a larger list, an unsigned server limit or the count of selected leaves.
export const MAX_NATIVE_GROUP_DEVICES = 8;
export const MAX_WIDE_GROUP_DEVICES = 16;
export type NativeGroupCapacityTier = "wide16";
export type NativeAsyncSetup = "async-v1";
export function capacityForSelection(ownerCount: number, deviceCount: number): NativeGroupCapacityTier | undefined {
  if (!Number.isSafeInteger(ownerCount) || !Number.isSafeInteger(deviceCount) ||
      ownerCount < 2 || ownerCount > 8 || deviceCount < ownerCount || deviceCount > ownerCount * 2)
    throw Error("INVALID_MLS_GROUP_CAPACITY");
  return ownerCount > 4 || deviceCount > MAX_NATIVE_GROUP_DEVICES ? "wide16" : undefined;
}
const selectionLimit = (tier?: NativeGroupCapacityTier) => tier === "wide16" ? MAX_WIDE_GROUP_DEVICES : MAX_NATIVE_GROUP_DEVICES;
export type GroupGenerationRequest = {
  asyncSetup?: NativeAsyncSetup;
  capacityTier?: NativeGroupCapacityTier;
  selectedDeviceIds: string[];
  receipt: string;
  previous: GenerationHead | null;
  nativeRequiredLegacyPolicy?: NativeRequiredLegacyPolicy;
};
export type GroupGenerationObservation = {
  asyncSetup?: NativeAsyncSetup;
  capacityTier?: NativeGroupCapacityTier;
  restartFrom: GenerationHead | null;
  previous: GenerationHead | null;
  transitionReceipt: string | null;
  state: "unrequested" | "pending" | "quarantined" | "active" | "invalidated";
  coordinatorDeviceId: string | null;
  roster: Array<{ deviceId: string }>;
};
type Rank = 0 | 1 | 2 | 3 | 4;
const rank: Record<GroupGenerationObservation["state"], Rank> = {
  unrequested: 0,
  pending: 1,
  quarantined: 2,
  active: 3,
  invalidated: 4,
};
export type GroupGenerationState = {
  asyncSetup?: NativeAsyncSetup;
  capacityTier?: NativeGroupCapacityTier;
  version: 1;
  key: string;
  head: GenerationHead | null;
  previous: GenerationHead | null;
  rank: Rank;
  receipt: string | null;
  coordinator: string | null;
  pending: GroupGenerationRequest | null;
  blocked: boolean;
};
export interface GroupGenerationStore {
  loadGroupGeneration(key: string): Promise<GroupGenerationState | undefined>;
  saveGroupGeneration(state: GroupGenerationState): Promise<void>;
}
const validHead = (head: GenerationHead | null): boolean =>
  head === null ||
  (typeof head === "object" &&
    Object.keys(head).length === 3 &&
    Number.isSafeInteger(head.generation) &&
    head.generation > 0 &&
    head.generation <= MAX_NATIVE_DM_GENERATIONS &&
    typeof head.groupId === "string" &&
    typeof head.rosterHash === "string" &&
    /^icmls_[a-f0-9]{32}$/.test(head.groupId) &&
    /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(head.rosterHash));
const validId = (id: string) =>
  typeof id === "string" && /^[0-9a-f]{16}$/.test(id);
const validReceipt = (id: string) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
function validSelection(ids: unknown, self: string, tier?: NativeGroupCapacityTier): ids is string[] {
  return (
    Array.isArray(ids) &&
    ids.length >= 2 &&
    (tier === undefined || tier === "wide16") &&
    ids.length <= selectionLimit(tier) &&
    ids.every((id, i) => validId(id) && (i === 0 || ids[i - 1] < id)) &&
    ids.includes(self)
  );
}
function sameSelection(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
const successor = (
  head: GenerationHead | null,
  previous: GenerationHead | null,
) =>
  head !== null &&
  head.generation === (previous?.generation ?? 0) + 1 &&
  head.groupId !== previous?.groupId &&
  head.rosterHash !== previous?.rosterHash;
function fail(
  ok: unknown,
  message = "NATIVE_GENERATION_LEDGER_INVALID",
): asserts ok {
  if (!ok) throw Error(message);
}
const copy = <T>(value: T): T => structuredClone(value);
/** Call only while holding the existing account/device-wide Web Lock. */
export const groupGenerationLedgerKey = (
  ownerId: string,
  deviceId: string,
  conversationId: string,
) =>
  JSON.stringify([
    "incommon:native-group-generation:v3",
    ownerId,
    deviceId,
    conversationId,
  ]);
export class GroupGenerationLedger {
  private writing = false;
  private constructor(
    private readonly store: GroupGenerationStore,
    private readonly deviceId: string,
    private state: GroupGenerationState,
  ) {}
  static async open(
    store: GroupGenerationStore,
    ownerId: string,
    deviceId: string,
    conversationId: string,
    predecessor: GenerationHead | null = null,
    predecessorPrevious: GenerationHead | null = null,
    hasV3Journal = false,
  ) {
    fail(
      validId(deviceId) &&
        validHead(predecessor) &&
        validHead(predecessorPrevious) &&
        (predecessor
          ? successor(predecessor, predecessorPrevious)
          : predecessorPrevious === null),
    );
    const key = groupGenerationLedgerKey(ownerId, deviceId, conversationId);
    const existing = await store.loadGroupGeneration(key);
    if (!existing) {
      fail(!hasV3Journal, "NATIVE_GENERATION_LEDGER_MISSING");
      const state: GroupGenerationState = {
        version: 1,
        key,
        head: copy(predecessor),
        previous: copy(predecessorPrevious),
        rank: 0,
        receipt: null,
        coordinator: null,
        pending: null,
        blocked: false,
      };
      await store.saveGroupGeneration(state);
      return new GroupGenerationLedger(store, deviceId, state);
    }
    fail(
      existing.version === 1 &&
        (existing.capacityTier === undefined || existing.capacityTier === "wide16") &&
        (existing.asyncSetup === undefined || (existing.asyncSetup === "async-v1" && !existing.capacityTier)) &&
        existing.key === key &&
        validHead(existing.head) &&
        validHead(existing.previous) &&
        [0, 1, 2, 3, 4].includes(existing.rank) &&
        (existing.receipt === null || validReceipt(existing.receipt)) &&
        (existing.coordinator === null || validId(existing.coordinator)) &&
        (existing.receipt === null) === (existing.coordinator === null) &&
        (existing.rank === 0 ||
          existing.rank === 4 ||
          existing.receipt !== null) &&
        (existing.head !== null || existing.receipt === null) &&
        typeof existing.blocked === "boolean" &&
        (!existing.head
          ? existing.previous === null && existing.rank === 0
          : successor(existing.head, existing.previous)) &&
        (!existing.pending ||
          (validSelection(existing.pending.selectedDeviceIds, deviceId, existing.pending.capacityTier) &&
            (!existing.pending.capacityTier || !!existing.pending.nativeRequiredLegacyPolicy) &&
            (existing.pending.asyncSetup === undefined || (existing.pending.asyncSetup === "async-v1" && !existing.pending.capacityTier && !existing.pending.nativeRequiredLegacyPolicy)) &&
            validReceipt(existing.pending.receipt) &&
            validHead(existing.pending.previous) &&
            (existing.pending.nativeRequiredLegacyPolicy === undefined ||
              validNativeRequiredLegacyPolicy(
                existing.pending.nativeRequiredLegacyPolicy,
              )) &&
            sameGeneration(existing.pending.previous, existing.head))),
    );
    fail(!existing.blocked, "NATIVE_GENERATION_TRANSITION_QUARANTINED");
    return new GroupGenerationLedger(store, deviceId, existing);
  }
  get head() {
    return copy(this.state.head);
  }
  get blocked() {
    return this.state.blocked;
  }
  get pending() {
    return copy(this.state.pending);
  }
  private async commit(next: GroupGenerationState) {
    fail(!this.writing, "NATIVE_GENERATION_WRITE_ALREADY_IN_PROGRESS");
    this.writing = true;
    try {
      await this.store.saveGroupGeneration(next);
      this.state = next;
    } catch (error) {
      this.state = { ...this.state, blocked: true };
      try {
        await this.store.saveGroupGeneration(this.state);
      } catch {
        /* Never continue on unavailable storage. */
      }
      throw error;
    } finally {
      this.writing = false;
    }
  }
  private async block(): Promise<never> {
    await this.commit({ ...this.state, blocked: true });
    throw Error("NATIVE_GENERATION_TRANSITION_QUARANTINED");
  }
  async observe(value: GroupGenerationObservation) {
    fail(!this.state.blocked && !this.writing);
    const { restartFrom: head, previous } = value;
    const nextRank = rank[value.state];
    const receipt = value.transitionReceipt;
    const coordinator = value.coordinatorDeviceId;
    const selected = nextRank >= 1 && nextRank <= 3;
    if (
      !validHead(head) ||
      !validHead(previous) ||
      nextRank === undefined ||
      (value.capacityTier !== undefined && (value.capacityTier !== "wide16" || !selected)) ||
      (value.asyncSetup !== undefined && (value.asyncSetup !== "async-v1" || !selected || value.capacityTier !== undefined)) ||
      (selected
        ? !receipt ||
          !validReceipt(receipt) ||
          !coordinator ||
          !validId(coordinator) ||
          value.roster.length < 2 ||
          value.roster.length > selectionLimit(value.capacityTier) ||
          new Set(value.roster.map((r) => r.deviceId)).size !==
            value.roster.length ||
          !value.roster.every((r) => validId(r.deviceId)) ||
          !value.roster.some((r) => r.deviceId === this.deviceId) ||
          !value.roster.some((r) => r.deviceId === coordinator)
        : receipt !== null || coordinator !== null) ||
      (head === null
        ? previous !== null || nextRank !== 0
        : !successor(head, previous))
    )
      return this.block();
    if (sameGeneration(head, this.state.head)) {
      if (
        !sameGeneration(previous, this.state.previous) ||
        nextRank < this.state.rank ||
        (selected && this.state.receipt !== null && (value.capacityTier !== this.state.capacityTier || value.asyncSetup !== this.state.asyncSetup)) ||
        (receipt !== null &&
          this.state.receipt !== null &&
          receipt !== this.state.receipt) ||
        (coordinator !== null &&
          this.state.coordinator !== null &&
          coordinator !== this.state.coordinator)
      )
        return this.block();
      if (nextRank !== this.state.rank || (receipt && !this.state.receipt))
        await this.commit({
          ...this.state,
          rank: nextRank,
          ...(selected && value.capacityTier ? { capacityTier: value.capacityTier } : {}),
          ...(selected && value.asyncSetup ? { asyncSetup: value.asyncSetup } : {}),
          receipt: receipt ?? this.state.receipt,
          coordinator: coordinator ?? this.state.coordinator,
        });
      return;
    }
    // First observation may be an existing generation on another device or a
    // legacy head. It is not peer approval: a new local MLS group still needs
    // all exact signed approvals and independent fingerprints.
    if (
      this.state.head !== null &&
      (!successor(head, this.state.head) ||
        !sameGeneration(previous, this.state.head))
    )
      return this.block();
    // A request from this device was persisted before any network mutation.
    // If another device won, retire the pending intent without retrying it.
    const intent = this.state.pending;
    if (
      intent &&
      (!successor(head, intent.previous) ||
        !sameGeneration(previous, intent.previous))
    )
      return this.block();
    if (intent && coordinator === this.deviceId && receipt !== intent.receipt)
      return this.block();
    if (
      intent &&
      receipt === intent.receipt &&
      (!sameGeneration(previous, intent.previous) ||
        value.coordinatorDeviceId !== this.deviceId ||
        value.capacityTier !== intent.capacityTier ||
        value.asyncSetup !== intent.asyncSetup ||
        !sameSelection(
          value.roster.map((r) => r.deviceId).sort(),
          intent.selectedDeviceIds,
        ))
    )
      return this.block();
    await this.commit({
      ...this.state,
      head: copy(head),
      capacityTier: value.capacityTier,
      asyncSetup: value.asyncSetup,
      previous: copy(previous),
      rank: nextRank,
      receipt,
      coordinator,
      pending: null,
    });
  }
  /** Call after the exact immutable policy marker is persisted and before
   * observing/using the next head. Any old unbound request is abandoned;
   * a new deliberate request must sign the policy tuple. Idempotent across
   * a crash between the two independent ledger writes. */
  async reconcileLegacyPolicy(policy: NativeRequiredLegacyPolicy | null) {
    fail(
      !this.state.blocked &&
        !this.writing &&
        (policy === null || validNativeRequiredLegacyPolicy(policy)),
    );
    const pending = this.state.pending;
    if (!pending) return;
    if (pending.nativeRequiredLegacyPolicy) {
      if (
        !sameNativeRequiredLegacyPolicy(
          pending.nativeRequiredLegacyPolicy,
          policy,
        )
      )
        return this.block();
    } else if (policy !== null) {
      await this.commit({ ...this.state, pending: null });
    }
  }
  async begin(
    selectedDeviceIds: string[],
    expected: GenerationHead | null,
    receipt: string = crypto.randomUUID(),
    policy?: NativeRequiredLegacyPolicy,
    capacityTier?: NativeGroupCapacityTier,
    asyncSetup?: NativeAsyncSetup,
  ) {
    fail(
      !this.state.blocked &&
        !this.state.pending &&
        !this.writing &&
        sameGeneration(this.state.head, expected) &&
        (expected?.generation ?? 0) < MAX_NATIVE_DM_GENERATIONS &&
        validSelection(selectedDeviceIds, this.deviceId, capacityTier) &&
        (!capacityTier || !!policy) &&
        (asyncSetup === undefined || (asyncSetup === "async-v1" && !policy && !capacityTier)) &&
        validReceipt(receipt) &&
        (policy === undefined || validNativeRequiredLegacyPolicy(policy)),
      "NATIVE_GENERATION_REQUEST_NOT_CURRENT",
    );
    const pending = {
      selectedDeviceIds: copy(selectedDeviceIds),
      receipt,
      previous: copy(expected),
      ...(policy ? { nativeRequiredLegacyPolicy: copy(policy) } : {}),
      ...(capacityTier ? { capacityTier } : {}),
      ...(asyncSetup ? { asyncSetup } : {}),
    };
    await this.commit({ ...this.state, pending });
    return copy(pending);
  }
}
