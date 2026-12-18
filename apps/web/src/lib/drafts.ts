/**
 * Local composer drafts (A04).
 *
 * The old format stored the raw text at `incommon:draft:<context>` and the
 * timestamp at `incommon:draft:<context>:updated`. Listing scanned every
 * key with the draft prefix, so each `:updated` key became a second
 * "draft" whose content was the raw ISO timestamp — the duplicates and
 * the timestamp-as-content bug. The autosave effect also ran on mount,
 * so merely opening the composer rewrote `updatedAt`.
 *
 * New records are one JSON value per draft under a user-scoped key
 * (`incommon:draft:v2:<userId>:<context>`) carrying content, composer
 * options and `updatedAt`. Legacy records are still read (never deleted
 * or rewritten by listing) and keep their original key as their stable
 * identity until the user edits or deletes them.
 */

export type DraftOptions = {
  mode?: "post" | "thread" | "article";
  articleTitle?: string;
  imageUrl?: string;
  imageAlt?: string;
  gallery?: string[];
  showPoll?: boolean;
  pollOptions?: string[];
  showImage?: boolean;
  schedule?: string;
  visibility?: string;
  friendsListId?: string;
  spoiler?: boolean;
  contentWarning?: string;
  replyPolicy?: string;
  quotePolicy?: string;
  language?: string;
};

export type DraftSnapshot = {
  content: string;
  options: DraftOptions;
};

export type LocalDraft = {
  /** Stable storage identity; editing writes back to this exact key. */
  key: string;
  content: string;
  parentId: string | null;
  updatedAt: string;
  /** Owner for v2 records; null for pre-account-scoping legacy drafts. */
  userId: string | null;
  legacy: boolean;
  options: DraftOptions;
  /** Identical copies grouped into this entry (kept in storage). */
  duplicateCount: number;
  duplicateKeys: string[];
};

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const PREFIX = "incommon:draft:";
const META_SUFFIXES = [":updated", ":meta"] as const;

export function draftContext(parentId?: string | null, quotedPostId?: string | null): string {
  if (parentId) return `reply:${parentId}`;
  if (quotedPostId) return `quote:${quotedPostId}`;
  return "post";
}

export function draftStorageKey(userId: string, parentId?: string | null, quotedPostId?: string | null): string {
  return `${PREFIX}v2:${userId}:${draftContext(parentId, quotedPostId)}`;
}

function legacyKey(parentId?: string | null): string {
  return parentId ? `${PREFIX}reply:${parentId}` : `${PREFIX}post`;
}

function isMetaKey(key: string): boolean {
  return META_SUFFIXES.some((suffix) => key.endsWith(suffix));
}

type ParsedKey = { userId: string | null; parentId: string | null; legacy: boolean };

function parseDraftKey(key: string): ParsedKey | null {
  if (!key.startsWith(PREFIX) || isMetaKey(key)) return null;
  const rest = key.slice(PREFIX.length);
  // Legacy chat drafts have no owner. Never offer them for public posting.
  if (rest.startsWith("chat:")) return null;
  if (rest.startsWith("v2:")) {
    const [, userId, ...context] = rest.split(":");
    if (!userId || !context.length) return null;
    const joined = context.join(":");
    return {
      userId,
      parentId: joined.startsWith("reply:") ? joined.slice("reply:".length) : null,
      legacy: false,
    };
  }
  return {
    userId: null,
    parentId: rest.startsWith("reply:") ? rest.slice("reply:".length) : null,
    legacy: true,
  };
}

const OPTION_DEFAULTS: Record<string, unknown> = {
  mode: "post",
  visibility: "public",
  replyPolicy: "everyone",
  quotePolicy: "everyone",
};

function normalizeOptions(options: DraftOptions | null | undefined): DraftOptions {
  if (!options || typeof options !== "object") return {};
  const out: DraftOptions = {};
  for (const [field, value] of Object.entries(options)) {
    // Older drafts infer inclusion from the presence of media. An explicit
    // opt-out must survive reload while retaining the files for re-enabling.
    if (field === "showImage" && value === false && (options.imageUrl || options.gallery?.length)) {
      out.showImage = false;
      continue;
    }
    if (value === undefined || value === null || value === "" || value === false) continue;
    if (OPTION_DEFAULTS[field] === value) continue;
    if (Array.isArray(value) && value.every((item) => !String(item).trim())) continue;
    (out as Record<string, unknown>)[field] = value;
  }
  return out;
}

/** A draft worth keeping: real text, or attachments/options alone. */
export function isEmptyDraft(snapshot: DraftSnapshot): boolean {
  return !snapshot.content.trim() && Object.keys(normalizeOptions(snapshot.options)).length === 0;
}

function snapshotFingerprint(snapshot: DraftSnapshot): string {
  return JSON.stringify({ content: snapshot.content, options: normalizeOptions(snapshot.options) });
}

export type StoredDraft = DraftSnapshot & { updatedAt: string; attempt?: PublishAttempt };

/** Read one draft record (v2 JSON or legacy raw text). Pure read. */
export function readDraft(storage: DraftStorage, key: string): StoredDraft | null {
  try {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<StoredDraft> & { v?: number };
      if (parsed && parsed.v === 2 && typeof parsed.content === "string") {
        return {
          content: parsed.content,
          ...(typeof parsed.attempt?.authorId === "string" && typeof parsed.attempt.key === "string" &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parsed.attempt.key)
            ? { attempt: parsed.attempt } : {}),
          options: normalizeOptions(parsed.options),
          updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
        };
      }
    } catch {
      // Not JSON: a legacy raw-text draft.
    }
    return {
      content: raw,
      options: {},
      updatedAt: storage.getItem(`${key}:updated`) ?? "",
    };
  } catch {
    return null;
  }
}

/**
 * The key a composer instance owns: its v2 key, unless only a legacy
 * draft exists for this context — then that key, so the existing draft
 * is edited in place instead of duplicated under a second identity.
 */
export function resolveDraftKey(
  storage: DraftStorage,
  userId: string,
  parentId?: string | null,
  quotedPostId?: string | null,
): string {
  const scoped = draftStorageKey(userId, parentId, quotedPostId);
  try {
    if (storage.getItem(scoped) !== null) return scoped;
    if (!quotedPostId) {
      const legacy = legacyKey(parentId);
      if (storage.getItem(legacy) !== null) return legacy;
    }
  } catch {
    // Storage unavailable; the scoped key is still the right identity.
  }
  return scoped;
}

export type SaveDraftResult = {
  /** True when a draft was written or an existing draft was cleared. */
  changed: boolean;
  removed: boolean;
  failed?: boolean;
  updatedAt: string;
};

/**
 * Upsert one draft. `updatedAt` moves only when content/options actually
 * change; an empty snapshot removes the record instead of storing a
 * blank draft. The timestamp lives inside the record (and, for legacy
 * keys, in the `:updated` sidecar) — never as the content.
 */
export function saveDraft(
  storage: DraftStorage,
  key: string,
  snapshot: DraftSnapshot,
  now: Date = new Date(),
): SaveDraftResult {
  const existing = readDraft(storage, key);
  if (isEmptyDraft(snapshot)) {
    if (existing) deleteLocalDraft(storage, key);
    return { changed: Boolean(existing), removed: true, updatedAt: "" };
  }
  if (existing && snapshotFingerprint(existing) === snapshotFingerprint(snapshot)) {
    return { changed: false, removed: false, updatedAt: existing.updatedAt };
  }
  const updatedAt = now.toISOString();
  const record = {
    v: 2,
    content: snapshot.content,
    options: normalizeOptions(snapshot.options),
    updatedAt,
  };
  try {
    storage.setItem(key, JSON.stringify(record));
  } catch {
    // Do not show the successful save timestamp when storage is denied or full.
    return { changed: false, removed: false, failed: true, updatedAt: "" };
  }
  if (parseDraftKey(key)?.legacy) {
    try {
      storage.setItem(`${key}:updated`, updatedAt);
    } catch {
      // The record includes its timestamp even if the legacy sidecar failed.
    }
  }
  return { changed: true, removed: false, updatedAt };
}

/** Explicit deletion only (user action or successful publish). */
export function deleteLocalDraft(storage: DraftStorage, key: string): void {
  try {
    storage.removeItem(key);
    for (const suffix of META_SUFFIXES) storage.removeItem(`${key}${suffix}`);
  } catch {
    // Nothing else to clean up.
  }
}

/**
 * List drafts for one account: its v2 records plus legacy (unscoped)
 * ones, which predate account separation and must not vanish. Other
 * accounts' v2 drafts are never shown. Pure read — opening /drafts
 * modifies nothing. Identical copies are grouped behind the newest
 * entry with a count; the copies stay in storage untouched.
 */
export function listLocalDrafts(storage: DraftStorage, userId?: string): LocalDraft[] {
  const rows: LocalDraft[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key) continue;
      const parsed = parseDraftKey(key);
      if (!parsed) continue;
      if (!parsed.legacy && userId && parsed.userId !== userId) continue;
      const stored = readDraft(storage, key);
      if (!stored || isEmptyDraft(stored)) continue;
      rows.push({
        key,
        content: stored.content,
        parentId: parsed.parentId,
        updatedAt: stored.updatedAt,
        userId: parsed.userId,
        legacy: parsed.legacy,
        options: stored.options,
        duplicateCount: 1,
        duplicateKeys: [key],
      });
    }
  } catch {
    return [];
  }
  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const grouped = new Map<string, LocalDraft>();
  for (const row of rows) {
    const fingerprint = `${row.parentId ?? ""}\n${snapshotFingerprint(row)}`;
    const primary = grouped.get(fingerprint);
    if (primary) {
      primary.duplicateCount += 1;
      primary.duplicateKeys.push(row.key);
    } else {
      grouped.set(fingerprint, row);
    }
  }
  return [...grouped.values()];
}

/** The composer owns the primary key. Copies may have been edited or
 * submitted separately while the network request was pending. */
export function deletePublishedCopies(storage: DraftStorage, draft: LocalDraft) {
  for (const key of draft.duplicateKeys) {
    if (key === draft.key) continue;
    const copy = readDraft(storage, key);
    if (copy && !copy.attempt && matchesDraft(draft, copy)) deleteLocalDraft(storage, key);
  }
}

export type PublishAttempt = { key: string; authorId: string };

export function matchesDraft(a: DraftSnapshot, b: DraftSnapshot) {
  return snapshotFingerprint(a) === snapshotFingerprint(b);
}

function publicationKey() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID is secure-context only; local HTTP installations can still
  // use the browser's cryptographic random bytes (RFC 9562 UUIDv4).
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  return Array.from(bytes, (n, index) =>
    ([4, 6, 8, 10].includes(index) ? "-" : "") + n.toString(16).padStart(2, "0"),
  ).join("");
}

/** Save a nonce in the draft itself before the request can leave. A real
 * edit replaces the entire v2 record (dropping the nonce); reopening an
 * unchanged draft preserves it. Never claim an unrelated tab's draft. */
export function beginPublication(
  identity: string, authorId: string, snapshot: DraftSnapshot,
): PublishAttempt {
  const fresh = { authorId, key: publicationKey() };
  if (!identity) return fresh;
  try {
    const current = readDraft(window.localStorage, identity);
    if (!current || !matchesDraft(snapshot, current)) return fresh;
    if (current.attempt?.authorId === authorId) return current.attempt;
    window.localStorage.setItem(identity, JSON.stringify({ v: 2, ...current, attempt: fresh }));
  } catch {
    // The mounted composer also keeps a copy for denied/quota-limited storage.
  }
  return fresh;
}
