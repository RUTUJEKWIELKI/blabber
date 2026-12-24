import { describe, expect, it } from "vitest";

import {
  deleteLocalDraft,
  deletePublishedCopies,
  draftStorageKey,
  listLocalDrafts,
  readDraft,
  resolveDraftKey,
  saveDraft,
  type DraftStorage,
} from "./drafts";

function fakeStorage(initial: Record<string, string> = {}): DraftStorage & { dump: () => Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
    dump: () => Object.fromEntries(map),
  };
}

const t1 = new Date("2026-12-14T10:00:00.000Z");
const t2 = new Date("2026-12-14T11:00:00.000Z");

describe("draft lifecycle (A04)", () => {
  it("quarantines ownerless text, replies and metadata without discarding them", () => {
    const records = {
      "incommon:draft:post": "Unknown author's draft",
      "incommon:draft:post:updated": t1.toISOString(),
      "incommon:draft:reply:p1": "Private reply draft",
      "incommon:draft:reply:p1:updated": t1.toISOString(),
    };
    const storage = fakeStorage(records);
    for (const viewer of ["user-a", "user-b", "", undefined]) {
      expect(listLocalDrafts(storage, viewer)).toEqual([]);
    }
    expect(storage.dump()).toEqual(records);
  });

  it("does not claim to save a new edit when storage is full", () => {
    const storage = fakeStorage();
    const key = draftStorageKey("user-a");
    saveDraft(storage, key, { content: "previous", options: {} }, t1);
    storage.setItem = () => { throw new Error("Quota exceeded"); };
    expect(saveDraft(storage, key, { content: "edited", options: {} }, t2))
      .toEqual({ changed: false, removed: false, failed: true, updatedAt: "" });
    expect(readDraft(storage, key)).toMatchObject({ content: "previous", updatedAt: t1.toISOString() });
  });

  it("listing is a pure read and does not touch updatedAt", () => {
    const storage = fakeStorage({
      "incommon:draft:post": "szkic",
      "incommon:draft:post:updated": "2026-12-14T10:00:00.000Z",
    });
    const before = storage.dump();
    listLocalDrafts(storage, "user-a");
    listLocalDrafts(storage, "user-a");
    expect(storage.dump()).toEqual(before);
  });

  it("autosave updates one stable record; mount/restore does not bump updatedAt", () => {
    const storage = fakeStorage();
    const key = draftStorageKey("user-a");
    expect(saveDraft(storage, key, { content: "cześć", options: {} }, t1))
      .toEqual({ changed: true, removed: false, updatedAt: t1.toISOString() });
    // Reopening the composer re-saves the restored snapshot: no change.
    expect(saveDraft(storage, key, { content: "cześć", options: {} }, t2))
      .toEqual({ changed: false, removed: false, updatedAt: t1.toISOString() });
    expect(saveDraft(storage, key, { content: "cześć!", options: {} }, t2).changed).toBe(true);
    const drafts = listLocalDrafts(storage, "user-a");
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.content).toBe("cześć!");
    expect(drafts[0]?.updatedAt).toBe(t2.toISOString());
  });

  it("empty and whitespace-only drafts are not stored", () => {
    const storage = fakeStorage();
    const key = draftStorageKey("user-a");
    saveDraft(storage, key, { content: "   ", options: {} }, t1);
    // Composer defaults alone do not make a draft.
    saveDraft(storage, key, { content: "", options: { mode: "post", visibility: "public", replyPolicy: "everyone", quotePolicy: "everyone", pollOptions: ["", ""], gallery: [] } }, t1);
    expect(listLocalDrafts(storage, "user-a")).toEqual([]);
    saveDraft(storage, key, { content: "tekst", options: {} }, t1);
    const cleared = saveDraft(storage, key, { content: "", options: {} }, t2);
    expect(cleared.removed).toBe(true);
    expect(listLocalDrafts(storage, "user-a")).toEqual([]);
    expect(storage.dump()).toEqual({});
  });

  it("attachments and options are preserved and count as a draft", () => {
    const storage = fakeStorage();
    const key = draftStorageKey("user-a");
    saveDraft(storage, key, {
      content: "",
      options: { imageUrl: "https://example.com/a.jpg", gallery: ["https://example.com/a.jpg"], showPoll: true, pollOptions: ["tak", "nie"], visibility: "friends", schedule: "2026-12-15T10:00" },
    }, t1);
    const [draft] = listLocalDrafts(storage, "user-a");
    expect(draft?.options.imageUrl).toBe("https://example.com/a.jpg");
    expect(draft?.options.pollOptions).toEqual(["tak", "nie"]);
    expect(draft?.options.visibility).toBe("friends");
    expect(readDraft(storage, key)?.options.schedule).toBe("2026-12-15T10:00");
  });

  it("accounts and contexts are separated; unattributable drafts remain hidden", () => {
    const storage = fakeStorage({ "incommon:draft:post": "stary szkic" });
    saveDraft(storage, draftStorageKey("user-a"), { content: "A post", options: {} }, t1);
    saveDraft(storage, draftStorageKey("user-b"), { content: "B post", options: {} }, t1);
    saveDraft(storage, draftStorageKey("user-a", "p9"), { content: "A reply", options: {} }, t1);
    saveDraft(storage, draftStorageKey("user-a", null, "q9"), { content: "A quote", options: {} }, t1);
    const forA = listLocalDrafts(storage, "user-a").map((d) => d.content).sort();
    expect(forA).toEqual(["A post", "A quote", "A reply"]);
    const forB = listLocalDrafts(storage, "user-b").map((d) => d.content).sort();
    expect(forB).toEqual(["B post"]);
  });

  it("identical unowned content is never grouped with an owned draft", () => {
    const storage = fakeStorage({
      "incommon:draft:post": "ten sam szkic",
      "incommon:draft:post:updated": "2026-12-14T09:00:00.000Z",
    });
    saveDraft(storage, draftStorageKey("user-a"), { content: "ten sam szkic", options: {} }, t1);
    const drafts = listLocalDrafts(storage, "user-a");
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.duplicateCount).toBe(1);
    expect(drafts[0]?.duplicateKeys).toEqual([draftStorageKey("user-a")]);
    // Both records still exist in storage.
    expect(storage.getItem("incommon:draft:post")).toBe("ten sam szkic");
    expect(storage.getItem(draftStorageKey("user-a"))).not.toBeNull();
  });

  it("publishing never deletes an unattributable copy, including stale archive entries", () => {
    const key = draftStorageKey("user-a");
    const legacy = "incommon:draft:post";
    const original = { content: "First", options: {} };
    const storage = fakeStorage({ [legacy]: original.content });
    saveDraft(storage, key, original, t1);
    const draft = listLocalDrafts(storage, "user-a")[0]!;
    expect(draft.key).toBe(key);
    draft.duplicateKeys.push(legacy); // Stale list from an older client.
    saveDraft(storage, key, { content: "Second", options: {} }, t2);
    saveDraft(storage, legacy, { content: "Other tab", options: {} }, t2);
    deletePublishedCopies(storage, draft);
    expect(readDraft(storage, key)?.content).toBe("Second");
    expect(readDraft(storage, legacy)?.content).toBe("Other tab");

    saveDraft(storage, legacy, original, t2);
    deletePublishedCopies(storage, draft);
    expect(readDraft(storage, legacy)?.content).toBe("First");
    expect(readDraft(storage, key)?.content).toBe("Second");
  });

  it("fresh post and reply composers never adopt unowned keys", () => {
    const storage = fakeStorage({
      "incommon:draft:post": "stary szkic",
      "incommon:draft:post:updated": "2026-12-14T09:00:00.000Z",
    });
    const key = resolveDraftKey(storage, "user-a");
    expect(key).toBe(draftStorageKey("user-a"));
    expect(resolveDraftKey(storage, "user-a", "p1")).toBe(draftStorageKey("user-a", "p1"));
    expect(readDraft(storage, key)).toBeNull();
    saveDraft(storage, key, { content: "stary szkic+", options: {} }, t2);
    const drafts = listLocalDrafts(storage, "user-a");
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.content).toBe("stary szkic+");
    expect(storage.getItem("incommon:draft:post")).toBe("stary szkic");
    expect(drafts[0]?.updatedAt).toBe(t2.toISOString());
  });

  it("explicit delete removes the record and its sidecars", () => {
    const storage = fakeStorage({
      "incommon:draft:post": "szkic",
      "incommon:draft:post:updated": "2026-12-14T09:00:00.000Z",
    });
    deleteLocalDraft(storage, "incommon:draft:post");
    expect(storage.dump()).toEqual({});
  });

  it("a draft whose text is literally an ISO timestamp is kept as text", () => {
    const storage = fakeStorage();
    saveDraft(storage, draftStorageKey("user-a"), { content: "2026-12-14T10:00:00.000Z", options: {} }, t1);
    expect(listLocalDrafts(storage, "user-a")[0]?.content).toBe("2026-12-14T10:00:00.000Z");
  });
});
