import {
  MAX_NATIVE_DM_GENERATIONS,
  sameGeneration,
  type GenerationHead,
} from "./native-dm-generation";
import {
  policyCoversKnownPredecessor,
  sameNativeRequiredLegacyArchive,
  validNativeRequiredLegacyArchive,
  type NativeRequiredLegacyArchive,
} from "./native-legacy-policy";
/** Deliberate, one-way ordinary transport closure. No content or key material is persisted here. */
export const CUTOVER_APPROVAL_MS = 5 * 60 * 1000;
export const ASYNC_CUTOVER_APPROVAL_MS = 24 * 60 * 60 * 1000;
export type NativeCutoverMarker = GenerationHead & { archiveClosedAt: string };
export type CutoverPayload = GenerationHead & {
  epoch: 1;
  groupStateTag: string;
  receipt: string;
  expectedPlaintextWritesClosed: false;
  intent: "close-legacy-plaintext";
  approvalWindow?: "24h";
};
type Pending = { payload: CutoverPayload; createdAt: number };
export type CutoverRecord = {
  version: 1;
  key: string;
  marker: NativeCutoverMarker | null;
  /** Null/absent denotes an older or not-yet-observed local record. */
  nativeRequired?: boolean | null;
  /** Separate policy closure; never stores synthetic historical MLS approvals. */
  nativeRequiredLegacyArchive?: NativeRequiredLegacyArchive | null;
  pending: Pending | null;
  expired: boolean;
  blocked: boolean;
};
export interface CutoverStore {
  loadCutover(key: string): Promise<CutoverRecord | undefined>;
  saveCutover(value: CutoverRecord): Promise<void>;
}
const digest = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const copy = <T>(v: T): T => structuredClone(v);
function fail(
  ok: unknown,
  message = "NATIVE_CUTOVER_LEDGER_INVALID",
): asserts ok {
  if (!ok) throw Error(message);
}
function validHead(value: GenerationHead) {
  return (
    value &&
    Number.isSafeInteger(value.generation) &&
    value.generation > 0 &&
    value.generation <= MAX_NATIVE_DM_GENERATIONS &&
    typeof value.groupId === "string" &&
    /^icmls_[a-f0-9]{32}$/.test(value.groupId) &&
    typeof value.rosterHash === "string" &&
    digest.test(value.rosterHash)
  );
}
function validPayload(value: CutoverPayload) {
  return (
    validHead(value) &&
    Object.keys(value).length === (value.approvalWindow === undefined ? 8 : 9) &&
    (value.approvalWindow === undefined || value.approvalWindow === "24h") &&
    value.epoch === 1 &&
    typeof value.groupStateTag === "string" &&
    digest.test(value.groupStateTag) &&
    typeof value.receipt === "string" &&
    uuid.test(value.receipt) &&
    value.expectedPlaintextWritesClosed === false &&
    value.intent === "close-legacy-plaintext"
  );
}
function validMarker(value: NativeCutoverMarker | null) {
  if (value === null) return true;
  try {
    return (
      validHead(value) &&
      Object.keys(value).length === 4 &&
      new Date(value.archiveClosedAt).toISOString() === value.archiveClosedAt
    );
  } catch {
    return false;
  }
}
function sameMarker(a: NativeCutoverMarker, b: NativeCutoverMarker) {
  return sameGeneration(a, b) && a.archiveClosedAt === b.archiveClosedAt;
}
function samePayload(a: CutoverPayload, b: CutoverPayload) {
  return (
    sameGeneration(a, b) &&
    a.epoch === b.epoch &&
    a.groupStateTag === b.groupStateTag &&
    a.receipt === b.receipt &&
    a.expectedPlaintextWritesClosed === b.expectedPlaintextWritesClosed &&
    a.intent === b.intent && a.approvalWindow === b.approvalWindow
  );
}
export const cutoverLedgerKey = (
  ownerId: string,
  deviceId: string,
  conversationId: string,
) =>
  JSON.stringify([
    "incommon:native-cutover:v3",
    ownerId,
    deviceId,
    conversationId,
  ]);
/** All calls run inside the same account/device Web Lock as the MLS engine. */
export class CutoverLedger {
  private writing = false;
  private constructor(
    private readonly store: CutoverStore,
    private state: CutoverRecord,
  ) {}
  static async open(
    store: CutoverStore,
    ownerId: string,
    deviceId: string,
    conversationId: string,
  ) {
    const key = cutoverLedgerKey(ownerId, deviceId, conversationId);
    const existing = await store.loadCutover(key);
    if (!existing) {
      const next: CutoverRecord = {
        version: 1,
        key,
        marker: null,
        nativeRequired: null,
        nativeRequiredLegacyArchive: null,
        pending: null,
        expired: false,
        blocked: false,
      };
      await store.saveCutover(next);
      return new CutoverLedger(store, next);
    }
    fail(
      existing.version === 1 &&
        existing.key === key &&
        validMarker(existing.marker) &&
        (existing.nativeRequired === undefined ||
          existing.nativeRequired === null ||
          typeof existing.nativeRequired === "boolean") &&
        (!existing.nativeRequired ||
          (!existing.marker &&
            !existing.pending &&
            !existing.expired &&
            !existing.nativeRequiredLegacyArchive)) &&
        (existing.nativeRequiredLegacyArchive == null ||
          (validNativeRequiredLegacyArchive(
            existing.nativeRequiredLegacyArchive,
          ) &&
            !existing.marker &&
            !existing.nativeRequired &&
            !existing.pending &&
            !existing.expired)) &&
        typeof existing.expired === "boolean" &&
        typeof existing.blocked === "boolean" &&
        (existing.pending === null ||
          (validPayload(existing.pending.payload) &&
            Number.isSafeInteger(existing.pending.createdAt) &&
            existing.pending.createdAt > 0)),
    );
    fail(!existing.blocked, "NATIVE_CUTOVER_QUARANTINED");
    return new CutoverLedger(store, existing);
  }
  get pending() {
    return copy(this.state.pending?.payload ?? null);
  }
  get marker() {
    return copy(this.state.marker);
  }
  get legacyMarker() {
    return copy(this.state.nativeRequiredLegacyArchive ?? null);
  }
  get expired() {
    return this.state.expired;
  }
  get blocked() {
    return this.state.blocked;
  }
  private async commit(next: CutoverRecord) {
    fail(!this.writing, "NATIVE_CUTOVER_WRITE_ALREADY_IN_PROGRESS");
    this.writing = true;
    try {
      await this.store.saveCutover(next);
      this.state = next;
    } catch (error) {
      this.state = { ...this.state, blocked: true };
      try {
        await this.store.saveCutover(this.state);
      } catch {
        /* Unusable storage: caller must stop. */
      }
      throw error;
    } finally {
      this.writing = false;
    }
  }
  private async block(): Promise<never> {
    await this.commit({ ...this.state, blocked: true });
    throw Error("NATIVE_CUTOVER_QUARANTINED");
  }
  /** Observe only cryptographically checked own approval payloads; a newer generation can never consume an old click. */
  async observe(
    marker: NativeCutoverMarker | null,
    head: GenerationHead | null,
    own: CutoverPayload | null,
    now = Date.now(),
    proofVisible = true,
    nativeRequired = false,
    nativeRequiredLegacyArchive: NativeRequiredLegacyArchive | null = null,
    knownPrePolicyHead: GenerationHead | null = null,
  ) {
    fail(!this.state.blocked && !this.writing);
    if (
      !validMarker(marker) ||
      typeof nativeRequired !== "boolean" ||
      (nativeRequiredLegacyArchive !== null &&
        (!validNativeRequiredLegacyArchive(nativeRequiredLegacyArchive) ||
          nativeRequired ||
          marker ||
          own ||
          this.state.marker ||
          this.state.nativeRequired ||
          (!this.state.nativeRequiredLegacyArchive &&
            !policyCoversKnownPredecessor(
              nativeRequiredLegacyArchive,
              knownPrePolicyHead,
            )))) ||
      (this.state.nativeRequiredLegacyArchive &&
        (!nativeRequiredLegacyArchive ||
          !sameNativeRequiredLegacyArchive(
            this.state.nativeRequiredLegacyArchive,
            nativeRequiredLegacyArchive,
          ))) ||
      (this.state.nativeRequired != null &&
        this.state.nativeRequired !== nativeRequired) ||
      (nativeRequired &&
        (marker || own || this.state.marker || this.state.pending)) ||
      (marker && (!head || marker.generation > head.generation)) ||
      (this.state.marker &&
        (!marker || !sameMarker(this.state.marker, marker))) ||
      (own && (!validPayload(own) || !head || !sameGeneration(own, head)))
    )
      return this.block();
    const pending = this.state.pending;
    let nextPending = pending,
      expired = this.state.expired;
    if (pending) {
      // The authorized platform policy—not this previously clicked vote—closed
      // plaintext. The old activation receipt must never be retried.
      if (nativeRequiredLegacyArchive) {
        nextPending = null;
        expired = false;
      } else if (own && sameGeneration(own, pending.payload)) {
        if (!samePayload(own, pending.payload)) return this.block();
        nextPending = null;
        expired = false;
      } else if (
        marker &&
        proofVisible &&
        head &&
        sameGeneration(head, pending.payload) &&
        sameGeneration(marker, pending.payload)
      ) {
        // A finalized cutover of our exact roster must include our exact signed receipt.
        return this.block();
      } else if (
        !head ||
        !sameGeneration(head, pending.payload) ||
        marker ||
        now < pending.createdAt ||
        now - pending.createdAt >= (pending.payload.approvalWindow === "24h" ? ASYNC_CUTOVER_APPROVAL_MS : CUTOVER_APPROVAL_MS)
      ) {
        nextPending = null;
        expired = !marker;
      }
    }
    if (marker || nativeRequired || nativeRequiredLegacyArchive)
      expired = false;
    if (
      (!this.state.marker && marker) ||
      this.state.nativeRequired !== nativeRequired ||
      (!this.state.nativeRequiredLegacyArchive &&
        nativeRequiredLegacyArchive) ||
      nextPending !== pending ||
      expired !== this.state.expired
    )
      await this.commit({
        ...this.state,
        marker: copy(marker),
        nativeRequired,
        nativeRequiredLegacyArchive: copy(nativeRequiredLegacyArchive),
        pending: nextPending,
        expired,
      });
  }
  async begin(
    head: GenerationHead,
    groupStateTag: string,
    receipt: string = crypto.randomUUID(),
    now = Date.now(),
    approvalWindow?: "24h",
  ) {
    fail(
      !this.state.blocked &&
        !this.state.marker &&
        !this.state.nativeRequired &&
        !this.state.nativeRequiredLegacyArchive &&
        !this.state.pending &&
        !this.writing &&
        validHead(head) &&
        Number.isSafeInteger(now) &&
        now > 0,
      "NATIVE_CUTOVER_INTENT_NOT_CURRENT",
    );
    const payload: CutoverPayload = {
      generation: head.generation,
      groupId: head.groupId,
      rosterHash: head.rosterHash,
      epoch: 1,
      groupStateTag,
      receipt,
      expectedPlaintextWritesClosed: false,
      intent: "close-legacy-plaintext",
      ...(approvalWindow ? { approvalWindow } : {}),
    };
    fail(validPayload(payload));
    await this.commit({
      ...this.state,
      pending: { payload, createdAt: now },
      expired: false,
    });
    return copy(payload);
  }
  async expire(receipt: string) {
    fail(
      !this.state.blocked &&
        !this.state.marker &&
        !this.state.nativeRequiredLegacyArchive &&
        this.state.pending?.payload.receipt === receipt,
      "NATIVE_CUTOVER_INTENT_NOT_CURRENT",
    );
    await this.commit({ ...this.state, pending: null, expired: true });
  }
}
