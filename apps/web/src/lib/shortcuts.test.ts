import { describe, expect, it } from "vitest";

import {
  CUSTOMIZABLE_SHORTCUTS,
  effectiveShortcutKey,
  isEditableTarget,
  resolveGoShortcut,
  shouldIgnoreShortcutEvent,
  SHORTCUT_DESTINATIONS,
  validateCustomShortcuts,
} from "./shortcuts";

describe("shortcut registry (A25)", () => {
  it("has unique ids, paths and default keys", () => {
    const ids = SHORTCUT_DESTINATIONS.map((d) => d.id);
    const paths = SHORTCUT_DESTINATIONS.map((d) => d.path);
    const keys = SHORTCUT_DESTINATIONS.map((d) => d.defaultKey);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(paths).size).toBe(paths.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("g+m resolves to exactly one destination: Messages, not Media", () => {
    expect(resolveGoShortcut("m")?.id).toBe("messages");
    expect(resolveGoShortcut("i")?.id).toBe("media");
    // Legacy saved profile that also bound Media to "m" (the old
    // placeholder suggested it) still resolves deterministically.
    expect(resolveGoShortcut("m", { media: "m" })?.id).toBe("messages");
  });

  it("resolves custom bindings and ignores unknown keys", () => {
    expect(resolveGoShortcut("1", { media: "1" })?.id).toBe("media");
    expect(resolveGoShortcut("M")?.id).toBe("messages");
    expect(resolveGoShortcut("")).toBeNull();
    expect(resolveGoShortcut("!")).toBeNull();
    const media = SHORTCUT_DESTINATIONS.find((d) => d.id === "media")!;
    expect(effectiveShortcutKey(media, {})).toBe("i");
    expect(effectiveShortcutKey(media, { media: "1" })).toBe("1");
  });

  it("customizable set matches the previously saved personalization keys", () => {
    expect(CUSTOMIZABLE_SHORTCUTS.map((d) => d.id)).toEqual([
      "home",
      "explore",
      "search",
      "notifications",
      "messages",
      "profile",
      "common",
      "media",
    ]);
  });
});

describe("validateCustomShortcuts", () => {
  it("accepts empty and non-conflicting bindings", () => {
    expect(validateCustomShortcuts({})).toEqual({});
    expect(validateCustomShortcuts({ media: "1", home: "2" })).toEqual({});
    // Rebinding to the destination's own default is fine.
    expect(validateCustomShortcuts({ messages: "m" })).toEqual({});
  });

  it("flags duplicates between two custom bindings", () => {
    const errors = validateCustomShortcuts({ media: "1", home: "1" });
    expect(errors.media?.kind).toBe("conflict");
    expect(errors.home?.kind).toBe("conflict");
  });

  it("flags conflicts with defaults, including non-customizable ones", () => {
    // Media on "m" collides with Messages' default (the A25 bug).
    expect(validateCustomShortcuts({ media: "m" }).media).toMatchObject({
      kind: "conflict",
      key: "m",
      conflictsWith: { id: "messages" },
    });
    // "b" is Bookmarks' default even though it cannot be rebound.
    expect(validateCustomShortcuts({ home: "b" }).home).toMatchObject({
      kind: "conflict",
      conflictsWith: { id: "bookmarks" },
    });
  });

  it("rejects non single letter/digit bindings", () => {
    expect(validateCustomShortcuts({ home: "?" }).home?.kind).toBe("invalid");
    expect(validateCustomShortcuts({ home: "/" }).home?.kind).toBe("invalid");
    expect(validateCustomShortcuts({ home: "ab" }).home?.kind).toBe("invalid");
  });
});

describe("shortcut event guard", () => {
  it("detects editable targets including contenteditable descendants", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const child = document.createElement("span");
    editor.append(child);
    document.body.append(input, textarea, select, editor);
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(textarea)).toBe(true);
    expect(isEditableTarget(select)).toBe(true);
    expect(isEditableTarget(child)).toBe(true);
    expect(isEditableTarget(document.body)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it("ignores typing, IME composition and modifier chords", () => {
    const input = document.createElement("input");
    document.body.append(input);
    expect(shouldIgnoreShortcutEvent({ key: "g", target: input })).toBe(true);
    expect(shouldIgnoreShortcutEvent({ key: "?", target: input })).toBe(true);
    expect(shouldIgnoreShortcutEvent({ key: "g", isComposing: true })).toBe(true);
    expect(shouldIgnoreShortcutEvent({ key: "Process", keyCode: 229 })).toBe(true);
    expect(shouldIgnoreShortcutEvent({ key: "k", ctrlKey: true })).toBe(true);
    expect(shouldIgnoreShortcutEvent({ key: "g", target: document.body })).toBe(false);
    // Escape still reaches dialog handling from inputs.
    expect(shouldIgnoreShortcutEvent({ key: "Escape", target: input })).toBe(false);
  });
});
