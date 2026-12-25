/** Local high-water mark for a generation-changing MLS test conversation.
 * The delivery service may not roll a device back to a previously observed
 * group. A missing successor chain or conflicting head blocks this device;
 * neither an old journal nor a new implicitly-created group is a recovery path.
 */
export const MAX_NATIVE_DM_GENERATIONS = 8;
export type GenerationHead = {
  generation: number;
  groupId: string;
  rosterHash: string;
};
export type GenerationRequest = {
  peerDeviceId: string;
  receipt: string;
  previous: GenerationHead | null;
};
export type GenerationObservation = {
  restartFrom: GenerationHead | null;
  previous: GenerationHead | null;
  transitionReceipt: string | null;
  state: "unrequested" | "pending" | "quarantined" | "active" | "invalidated";
  coordinatorDeviceId: string | null;
  roster: Array<{ deviceId: string }>;
};
type Rank = 0 | 1 | 2 | 3 | 4;
const rank: Record<GenerationObservation["state"], Rank> = {
  unrequested: 0,
  pending: 1,
  quarantined: 2,
  active: 3,
  invalidated: 4,
};
export type GenerationState = {
  version: 1;
  key: string;
  head: GenerationHead | null;
  previous: GenerationHead | null;
  rank: Rank;
  receipt: string | null;
  coordinator: string | null;
  pending: GenerationRequest | null;
  blocked: boolean;
};
export interface GenerationStore {
  loadGeneration(key: string): Promise<GenerationState | undefined>;
  saveGeneration(state: GenerationState): Promise<void>;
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
export function sameGeneration(
  a: GenerationHead | null,
  b: GenerationHead | null,
) {
  if (!a || !b) return a === b;
  return (
    a.generation === b.generation &&
    a.groupId === b.groupId &&
    a.rosterHash === b.rosterHash
  );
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
export const generationLedgerKey = (
  ownerId: string,
  deviceId: string,
  conversationId: string,
) =>
  JSON.stringify([
    "incommon:native-dm-generation:v2",
    ownerId,
    deviceId,
    conversationId,
  ]);
export class GenerationLedger {
  private writing = false;
  private constructor(
    private readonly store: GenerationStore,
    private readonly deviceId: string,
    private state: GenerationState,
  ) {}
  static async open(
    store: GenerationStore,
    ownerId: string,
    deviceId: string,
    conversationId: string,
    legacyHead: GenerationHead | null = null,
    hasV2Journal = false,
  ) {
    fail(
      validId(deviceId) &&
        validHead(legacyHead) &&
        (!legacyHead || legacyHead.generation === 1),
    );
    const key = generationLedgerKey(ownerId, deviceId, conversationId);
    const existing = await store.loadGeneration(key);
    if (!existing) {
      fail(!hasV2Journal, "NATIVE_GENERATION_LEDGER_MISSING");
      const state: GenerationState = {
        version: 1,
        key,
        head: copy(legacyHead),
        previous: null,
        rank: 0,
        receipt: null,
        coordinator: null,
        pending: null,
        blocked: false,
      };
      await store.saveGeneration(state);
      return new GenerationLedger(store, deviceId, state);
    }
    fail(
      existing.version === 1 &&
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
          (validId(existing.pending.peerDeviceId) &&
            existing.pending.peerDeviceId !== deviceId &&
            validReceipt(existing.pending.receipt) &&
            validHead(existing.pending.previous) &&
            sameGeneration(existing.pending.previous, existing.head))),
    );
    fail(!existing.blocked, "NATIVE_GENERATION_TRANSITION_QUARANTINED");
    return new GenerationLedger(store, deviceId, existing);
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
  private async commit(next: GenerationState) {
    fail(!this.writing, "NATIVE_GENERATION_WRITE_ALREADY_IN_PROGRESS");
    this.writing = true;
    try {
      await this.store.saveGeneration(next);
      this.state = next;
    } catch (error) {
      this.state = { ...this.state, blocked: true };
      try {
        await this.store.saveGeneration(this.state);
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
  async observe(value: GenerationObservation) {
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
      (selected
        ? !receipt ||
          !validReceipt(receipt) ||
          !coordinator ||
          !validId(coordinator) ||
          value.roster.length !== 2 ||
          new Set(value.roster.map((r) => r.deviceId)).size !== 2 ||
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
          receipt: receipt ?? this.state.receipt,
          coordinator: coordinator ?? this.state.coordinator,
        });
      return;
    }
    // First observation may be an existing generation on another device or a
    // legacy head. It is not peer approval: a new local MLS group still needs
    // both exact signed approvals and independent fingerprints.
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
        !value.roster.some((r) => r.deviceId === intent.peerDeviceId))
    )
      return this.block();
    await this.commit({
      ...this.state,
      head: copy(head),
      previous: copy(previous),
      rank: nextRank,
      receipt,
      coordinator,
      pending: null,
    });
  }
  async begin(
    peerDeviceId: string,
    expected: GenerationHead | null,
    receipt: string = crypto.randomUUID(),
  ) {
    fail(
      !this.state.blocked &&
        !this.state.pending &&
        !this.writing &&
        sameGeneration(this.state.head, expected) &&
        (expected?.generation ?? 0) < MAX_NATIVE_DM_GENERATIONS &&
        validId(peerDeviceId) &&
        peerDeviceId !== this.deviceId &&
        validReceipt(receipt),
      "NATIVE_GENERATION_REQUEST_NOT_CURRENT",
    );
    const pending = { peerDeviceId, receipt, previous: copy(expected) };
    await this.commit({ ...this.state, pending });
    return copy(pending);
  }
}
