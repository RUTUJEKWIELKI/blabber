/** Test-only native MLS single-writer journal. Wire's OPFS and this IDB
 * cannot be atomically committed together. Ambiguous operations quarantine
 * the generation instead of re-encrypting with uncertain ratchet state. */
import type {
  GenerationHead,
  GenerationState,
  GenerationStore,
} from "./native-dm-generation";
import type { GroupGenerationState, GroupGenerationStore } from "./native-group-generation";
import type { CutoverRecord, CutoverStore } from "./native-cutover-ledger";
export type Scope = {
  protocol?: 2 | 3;
  ownerId: string;
  deviceId: string;
  conversationId: string;
  generation: number;
  groupId: string;
  rosterHash: string;
};
export type OutboundAction = "publishPackage" | "commit" | "send";
type Kind = OutboundAction | "receive";
export type Cached = {
  receipt: string;
  deviceId: string;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
  /** Authenticated opaque attachment reference only; descriptor is encrypted by cacheKey. */
  attachmentId?: string;
};
export type Sent = {
  seq: number;
  receipt: string;
  deviceId: string;
  bytes: string;
  kind: "commit" | "application";
  attachmentIds?: string[];
};
export type Outbox = {
  action: OutboundAction;
  payload: string;
  receipt: string;
  cached?: Cached;
};
export type JournalState = {
  version: 1;
  scope: string;
  cacheKey: CryptoKey;
  cursor: number;
  phase: "idle" | "preparing" | "outbox" | "quarantine";
  intent?: { kind: Kind; receipt: string };
  outbox?: Outbox;
  sent: Sent[];
  timeline: Array<Cached & { seq: number }>;
};
export interface JournalStore {
  load(scope: string): Promise<JournalState | undefined>;
  save(state: JournalState): Promise<void>;
}
// Preserve the existing retention/storage ceiling. The UI decrypts only an
// explicitly bounded window by default, not the entire cache on every poll.
export const NATIVE_HISTORY_MAX = 500;
export const NATIVE_HISTORY_PAGE = 50;
const MAX_HISTORY = NATIVE_HISTORY_MAX;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
function fail(
  condition: unknown,
  message = "NATIVE_MLS_JOURNAL_INVALID",
): asserts condition {
  if (!condition) throw Error(message);
}
export function journalScope(scope: Scope): string {
  return JSON.stringify([
    scope.protocol === 3 ? "incommon:native-dm-journal:v3" : scope.protocol === 2
      ? "incommon:native-dm-journal:v2"
      : "incommon:native-dm-journal:v1",
    scope.ownerId,
    scope.deviceId,
    scope.conversationId,
    scope.generation,
    scope.groupId,
    scope.rosterHash,
  ]);
}
export function openBrowserJournalStore(): Promise<
  JournalStore &
    GenerationStore & GroupGenerationStore & CutoverStore & {
      legacyHead(
        ownerId: string,
        deviceId: string,
        conversationId: string,
      ): Promise<GenerationHead | null>;
      hasV2Journal(
        ownerId: string,
        deviceId: string,
        conversationId: string,
      ): Promise<boolean>;
      hasV3Journal(ownerId: string, deviceId: string, conversationId: string): Promise<boolean>;
      close(): void;
    }
> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("incommon-native-dm-journal-v1", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("journal"))
        db.createObjectStore("journal", { keyPath: "scope" });
      if (!db.objectStoreNames.contains("generation"))
        db.createObjectStore("generation", { keyPath: "key" });
    };
    request.onerror = request.onblocked = () =>
      reject(Error("NATIVE_JOURNAL_UNAVAILABLE"));
    request.onsuccess = () => {
      const db = request.result;
      function op(
        table: "journal" | "generation",
        writable: boolean,
        action: (store: IDBObjectStore) => IDBRequest,
      ): Promise<any> {
        return new Promise((ok, bad) => {
          const tx = db.transaction(table, writable ? "readwrite" : "readonly");
          const req = action(tx.objectStore(table));
          tx.oncomplete = () => ok(req.result);
          tx.onerror = tx.onabort = () =>
            bad(Error("NATIVE_JOURNAL_STORAGE_FAILED"));
        });
      }
      resolve({
        load: (key) => op("journal", false, (s) => s.get(key)),
        save: (state) => op("journal", true, (s) => s.put(state)),
        loadGeneration: (key) => op("generation", false, (s) => s.get(key)),
        saveGeneration: (state: GenerationState) =>
          op("generation", true, (s) => s.put(state)),
        loadGroupGeneration: (key) => op("generation", false, (s) => s.get(key)),
        loadCutover: (key) => op("generation", false, (s) => s.get(key)),
        saveCutover: (state: CutoverRecord) => op("generation", true, (s) => s.put(state)),
        saveGroupGeneration: (state: GroupGenerationState) => op("generation", true, (s) => s.put(state)),
        async legacyHead(
          ownerId: string,
          deviceId: string,
          conversationId: string,
        ) {
          // Read scope metadata only. Never open or copy predecessor ciphertext,
          // cached plaintext, Wire state or an old outbox into a v2 journal.
          const prefix =
            JSON.stringify([
              "incommon:native-dm-journal:v1",
              ownerId,
              deviceId,
              conversationId,
            ]).slice(0, -1) + ",";
          const keys: IDBValidKey[] = await op("journal", false, (s) =>
            s.getAllKeys(IDBKeyRange.bound(prefix, prefix + "\uffff"), 2),
          );
          fail(keys.length <= 1, "NATIVE_LEGACY_GENERATION_AMBIGUOUS");
          if (!keys.length) return null;
          fail(typeof keys[0] === "string");
          const [
            domain,
            owner,
            device,
            conversation,
            generation,
            groupId,
            rosterHash,
          ] = JSON.parse(keys[0]);
          fail(
            domain === "incommon:native-dm-journal:v1" &&
              owner === ownerId &&
              device === deviceId &&
              conversation === conversationId &&
              generation === 1 &&
              /^icmls_[a-f0-9]{32}$/.test(groupId) &&
              canonicalBase64url(rosterHash, 32, 32),
            "NATIVE_LEGACY_GENERATION_INVALID",
          );
          return { generation, groupId, rosterHash };
        },
        async hasV2Journal(ownerId, deviceId, conversationId) {
          const prefix =
            JSON.stringify([
              "incommon:native-dm-journal:v2",
              ownerId,
              deviceId,
              conversationId,
            ]).slice(0, -1) + ",";
          const keys: IDBValidKey[] = await op("journal", false, (s) =>
            s.getAllKeys(IDBKeyRange.bound(prefix, prefix + "\uffff"), 1),
          );
          return keys.length !== 0;
        },
        async hasV3Journal(ownerId, deviceId, conversationId) {
          const prefix = JSON.stringify(["incommon:native-dm-journal:v3", ownerId, deviceId, conversationId]).slice(0, -1) + ",";
          const keys: IDBValidKey[] = await op("journal", false, (s) => s.getAllKeys(IDBKeyRange.bound(prefix, prefix + "\uffff"), 1));
          return keys.length !== 0;
        },
        close: () => db.close(),
      });
    };
  });
}
function clone(state: JournalState): JournalState {
  return structuredClone(state);
}
const validReceipt = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(value);
const validDevice = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{16}$/.test(value);
function canonicalBase64url(
  value: unknown,
  maxBytes = 65536,
  exactBytes?: number,
): value is string {
  if (
    typeof value !== "string" ||
    value.length < 2 ||
    value.length > Math.ceil((maxBytes * 8) / 6) ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    return false;
  const remainder = value.length % 4,
    length = Math.floor((value.length * 6) / 8);
  return (
    remainder !== 1 &&
    (remainder !== 2 || "AQgw".includes(value.at(-1)!)) &&
    (remainder !== 3 || "AEIMQUYcgkosw048".includes(value.at(-1)!)) &&
    length <= maxBytes &&
    (exactBytes === undefined || length === exactBytes)
  );
}
function checkedPayload(
  action: OutboundAction,
  payload: string,
  receipt: string,
  scope: Scope,
): { bytes: string; attachmentIds?: string[] } {
  fail(typeof payload === "string" && payload.length <= 200_000);
  const data: unknown = JSON.parse(payload);
  fail(data && typeof data === "object" && !Array.isArray(data));
  const fields = data as Record<string, unknown>;
  fail(action === "publishPackage" || action === "commit" || action === "send");
  const baseKeys =
    action === "publishPackage"
      ? ["generation", "bytes", "signature"]
      : action === "commit"
        ? ["generation", "receipt", "bytes", "welcome"]
        : ["generation", "receipt", "bytes"];
  const keys =
    scope.protocol ? [...baseKeys, "groupId", "rosterHash"] : baseKeys;
  const attachmentIds = fields.attachmentIds;
  if (Object.hasOwn(fields, "attachmentIds")) {
    fail((scope.protocol === 2 || scope.protocol === 3) && action === "send" && Array.isArray(attachmentIds) && attachmentIds.length === 1 && canonicalBase64url(attachmentIds[0],32,32), "NATIVE_OUTBOX_ATTACHMENT_INVALID");
    keys.push("attachmentIds");
  }
  // Strict action-specific, canonical JSON prevents extra plaintext fields or
  // duplicate names from entering the durable outbox and the transport.
  fail(
    Object.keys(fields).length === keys.length &&
      keys.every((key) => Object.hasOwn(fields, key)) &&
      JSON.stringify(fields) === payload,
    "NATIVE_OUTBOX_ENVELOPE_INVALID",
  );
  fail(
    fields.generation === scope.generation &&
      canonicalBase64url(fields.bytes) &&
      (!scope.protocol ||
        (fields.groupId === scope.groupId &&
          fields.rosterHash === scope.rosterHash)),
  );
  if (action === "publishPackage")
    fail(canonicalBase64url(fields.signature, 64, 64));
  else
    fail(
      fields.receipt === receipt &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          receipt,
        ),
      "NATIVE_OUTBOX_RECEIPT_MISMATCH",
    );
  if (action === "commit") fail(canonicalBase64url(fields.welcome));
  return { bytes: fields.bytes, ...(Array.isArray(attachmentIds) ? { attachmentIds: [attachmentIds[0] as string] } : {}) };
}
function validCachedCiphertext(value: unknown) {
  try {
    // Intrinsic brand check accepts genuine ArrayBuffers from another realm
    // without trusting a caller-supplied byteLength or Symbol.toStringTag.
    const length = Object.getOwnPropertyDescriptor(
      ArrayBuffer.prototype,
      "byteLength",
    )!.get!.call(value);
    return length >= 16 && length <= 8016;
  } catch {
    return false;
  }
}
function checkedCache(cached: Cached, receipt: string, deviceId?: string) {
  fail(
    Object.keys(cached).length === (cached.attachmentId === undefined ? 4 : 5) &&
      (cached.attachmentId === undefined || (Object.hasOwn(cached,"attachmentId") && canonicalBase64url(cached.attachmentId,32,32))) &&
      ["receipt", "deviceId", "iv", "ciphertext"].every((key) =>
        Object.hasOwn(cached, key),
      ) &&
      cached.receipt === receipt &&
      validReceipt(cached.receipt) &&
      validDevice(cached.deviceId) &&
      (deviceId === undefined || cached.deviceId === deviceId) &&
      ArrayBuffer.isView(cached.iv) &&
      cached.iv.byteLength === 12 &&
      validCachedCiphertext(cached.ciphertext),
    "NATIVE_MESSAGE_CACHE_MISMATCH",
  );
}
function cleanCached(cached: Cached): Cached {
  return {
    receipt: cached.receipt,
    deviceId: cached.deviceId,
    iv: Uint8Array.from(cached.iv),
    ciphertext: cached.ciphertext.slice(0),
    ...(cached.attachmentId === undefined ? {} : {attachmentId: cached.attachmentId}),
  };
}

export class DurableDmJournal {
  private writing = false;
  private constructor(
    private readonly store: JournalStore,
    private readonly scope: Scope,
    private state: JournalState,
  ) {}
  static async open(store: JournalStore, scope: Scope, allowCreate: boolean) {
    const key = journalScope(scope);
    let state = await store.load(key);
    if (!state) {
      fail(allowCreate, "NATIVE_GENERATION_STATE_MISSING_CANNOT_RESTORE");
      state = {
        version: 1,
        scope: key,
        cacheKey: await crypto.subtle.generateKey(
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        ),
        phase: "idle",
        cursor: 0,
        sent: [],
        timeline: [],
      };
      await store.save(state);
    }
    fail(
      state.version === 1 &&
        state.scope === key &&
        state.cacheKey instanceof CryptoKey &&
        !state.cacheKey.extractable &&
        Number.isSafeInteger(state.cursor) &&
        state.cursor >= 0 &&
        Array.isArray(state.sent) &&
        Array.isArray(state.timeline) &&
        state.timeline.length <= MAX_HISTORY,
    );
    if (state.phase === "preparing") {
      state = { ...state, phase: "quarantine" };
      await store.save(state);
    }
    fail(["idle", "outbox", "quarantine"].includes(state.phase));
    // A resumed pending outbox is validated before exposing a retry to the
    // transport. Discard invalid/corrupt payloads instead of forwarding them.
    if (state.phase === "outbox") {
      try {
        const pending = state.outbox;
        fail(pending && !state.intent && validReceipt(pending.receipt));
        const envelope=checkedPayload(pending.action, pending.payload, pending.receipt, scope);
        fail(envelope.attachmentIds?.[0]===pending.cached?.attachmentId,"NATIVE_OUTBOX_ATTACHMENT_INVALID");
        if (pending.cached) {
          fail(pending.action === "send");
          checkedCache(pending.cached, pending.receipt, scope.deviceId);
        }
      } catch {
        state = {
          ...state,
          phase: "quarantine",
          outbox: undefined,
          intent: undefined,
        };
        await store.save(state);
      }
    } else if (state.phase === "idle" && (state.outbox || state.intent)) {
      state = {
        ...state,
        phase: "quarantine",
        outbox: undefined,
        intent: undefined,
      };
      await store.save(state);
    }
    return new DurableDmJournal(store, scope, state);
  }
  get phase() {
    return this.state.phase;
  }
  get cursor() {
    return this.state.cursor;
  }
  get pendingOutbox() {
    return this.phase === "outbox" && this.state.outbox
      ? structuredClone(this.state.outbox)
      : undefined;
  }
  get sent() {
    return structuredClone(this.state.sent);
  }
  get hasTimeline() {
    return this.state.timeline.length > 0;
  }
  private async commit(next: JournalState) {
    // One device lock excludes another tab; a separate synchronous guard
    // excludes overlapping operations inside the same async lock callback.
    fail(!this.writing, "NATIVE_JOURNAL_WRITE_ALREADY_IN_PROGRESS");
    this.writing = true;
    try {
      await this.store.save(next);
      this.state = next;
    } catch (error) {
      this.state = { ...this.state, phase: "quarantine" };
      try {
        await this.store.save(this.state);
      } catch {
        /* Storage is unusable, and caller must stop. */
      }
      throw error;
    } finally {
      this.writing = false;
    }
  }
  async quarantine() {
    await this.commit({ ...this.state, phase: "quarantine" });
  }
  async begin(kind: Kind, receipt: string = crypto.randomUUID()) {
    fail(
      this.state.phase === "idle",
      "NATIVE_GENERATION_ALREADY_HAS_A_PENDING_OPERATION",
    );
    fail(validReceipt(receipt));
    await this.commit({
      ...this.state,
      phase: "preparing",
      intent: { kind, receipt },
    });
    return receipt;
  }
  async protect(
    text: string,
    receipt: string,
    deviceId: string,
    attachmentId?: string,
  ): Promise<Cached> {
    fail(
      this.state.phase === "preparing" &&
        this.state.intent?.receipt === receipt,
    );
    fail(
      typeof text === "string" && validDevice(deviceId) &&
        (attachmentId === undefined ? text.length <= 2000 : (this.scope.protocol === 2 || this.scope.protocol === 3) && canonicalBase64url(attachmentId,32,32) && encoder.encode(text).byteLength <= 2048),
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: encoder.encode(
          JSON.stringify([this.state.scope, receipt, deviceId, ...(attachmentId === undefined ? [] : ["attachment",attachmentId])]),
        ),
      },
      this.state.cacheKey,
      encoder.encode(text),
    );
    return { receipt, deviceId, iv, ciphertext, ...(attachmentId === undefined ? {} : {attachmentId}) };
  }
  async ready(
    action: OutboundAction,
    payload: string,
    receipt: string,
    cached?: Cached,
  ) {
    fail(
      this.state.phase === "preparing" &&
        this.state.intent?.kind === action &&
        this.state.intent.receipt === receipt,
    );
    const envelope=checkedPayload(action, payload, receipt, this.scope);
    fail(envelope.attachmentIds?.[0]===cached?.attachmentId,"NATIVE_OUTBOX_ATTACHMENT_INVALID");
    if (cached) {
      fail(action === "send");
      checkedCache(cached, receipt, this.scope.deviceId);
    }
    await this.commit({
      ...this.state,
      phase: "outbox",
      outbox: {
        action,
        payload,
        receipt,
        cached: cached ? cleanCached(cached) : undefined,
      },
      intent: undefined,
    });
  }
  async acknowledge(seq?: number, sent?: Sent) {
    const operation = this.state.outbox;
    fail(this.state.phase === "outbox" && operation);
    const next = clone(this.state);
    next.phase = "idle";
    next.outbox = undefined;
    if (operation.action === "publishPackage") {
      fail(seq === undefined && sent === undefined);
    } else {
      const payload = checkedPayload(
        operation.action,
        operation.payload,
        operation.receipt,
        this.scope,
      );
      fail(
        Number.isSafeInteger(seq) &&
          seq! > this.cursor &&
          sent?.receipt === operation.receipt &&
          sent.seq === seq &&
          sent.deviceId === this.scope.deviceId &&
          sent.bytes === payload.bytes &&
          JSON.stringify(sent.attachmentIds??[])===JSON.stringify(payload.attachmentIds??[]) &&
          sent.kind ===
            (operation.action === "commit" ? "commit" : "application") &&
          (operation.action !== "commit" || seq === 1),
        "NATIVE_DELIVERY_ACKNOWLEDGEMENT_MISMATCH",
      );
      fail(
        !next.sent.some(
          (r) => r.seq === seq || r.receipt === operation.receipt,
        ),
      );
      next.sent.push({
        seq: seq!,
        receipt: operation.receipt,
        deviceId: this.scope.deviceId,
        bytes: payload.bytes,
        kind: operation.action === "commit" ? "commit" : "application",
        ...(payload.attachmentIds ? {attachmentIds: [...payload.attachmentIds]} : {}),
      });
      if (operation.cached) {
        next.timeline.push({ ...operation.cached, seq: seq! });
        next.timeline.sort((a, b) => a.seq - b.seq);
        next.timeline = next.timeline.slice(-MAX_HISTORY);
      }
    }
    await this.commit(next);
  }
  async advanceOwn(event: Sent) {
    fail(this.phase === "idle" && event.seq === this.cursor + 1);
    const previous = this.state.sent.find((s) => s.seq === event.seq);
    fail(
      previous &&
        previous.receipt === event.receipt &&
        previous.deviceId === event.deviceId &&
        previous.bytes === event.bytes &&
        previous.kind === event.kind &&
        JSON.stringify(previous.attachmentIds??[])===JSON.stringify(event.attachmentIds??[]),
      "OWN_ENCRYPTED_EVENT_RECEIPT_MISMATCH",
    );
    await this.commit({
      ...this.state,
      cursor: event.seq,
      sent: this.state.sent.filter((s) => s.seq > event.seq),
    });
  }
  async received(seq: number, receipt: string, cached?: Cached) {
    fail(
      this.phase === "preparing" &&
        this.state.intent?.kind === "receive" &&
        this.state.intent.receipt === receipt &&
        Number.isSafeInteger(seq) &&
        seq === this.cursor + 1,
    );
    if (cached) {
      checkedCache(cached, receipt);
      fail(
        cached.deviceId !== this.scope.deviceId,
        "NATIVE_OWN_EVENT_MUST_MATCH_OUTBOUND_RECEIPT",
      );
    }
    const next = clone(this.state);
    next.cursor = seq;
    next.phase = "idle";
    next.intent = undefined;
    if (cached) {
      next.timeline.push({ ...cleanCached(cached), seq });
      next.timeline.sort((a, b) => a.seq - b.seq);
      next.timeline = next.timeline.slice(-MAX_HISTORY);
    }
    await this.commit(next);
  }
  get retainedMessageCount() {
    return this.state.timeline.length;
  }
  async messageRecords(window?: { limit: number; before?: number; seq?: number }) {
    fail(this.phase !== "quarantine", "NATIVE_GENERATION_QUARANTINED");
    let entries = this.state.timeline;
    if (window) {
      fail(Number.isSafeInteger(window.limit) && window.limit > 0 && window.limit <= MAX_HISTORY);
      fail(window.before === undefined || (Number.isSafeInteger(window.before) && window.before > 0));
      fail(window.seq === undefined || (Number.isSafeInteger(window.seq) && window.seq > 0));
      fail(window.seq === undefined || window.before === undefined);
      if (window.seq !== undefined)
        entries = entries.filter((entry) => entry.seq === window.seq);
      else if (window.before !== undefined)
        entries = entries.filter((entry) => entry.seq < window.before!);
      entries = entries.slice(-window.limit);
    }
    const output = [];
    for (const entry of entries) {
      const raw = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: entry.iv,
          additionalData: encoder.encode(
            JSON.stringify([this.state.scope, entry.receipt, entry.deviceId, ...(entry.attachmentId === undefined ? [] : ["attachment",entry.attachmentId])]),
          ),
        },
        this.state.cacheKey,
        entry.ciphertext,
      );
      try {
        output.push({
          seq: entry.seq,
          deviceId: entry.deviceId,
          receipt: entry.receipt,
          attachmentId: entry.attachmentId,
          text: decoder.decode(raw),
        });
      } finally {
        new Uint8Array(raw).fill(0);
      }
    }
    return output;
  }
  async messages() {
    return (await this.messageRecords()).filter(entry=>entry.attachmentId===undefined).map(({seq,deviceId,text})=>({seq,deviceId,text}));
  }
}
