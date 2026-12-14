import type { MessageKey } from "./i18n";

/**
 * Single registry for `g`-then-key navigation shortcuts (A25) and the
 * command palette's page index (A24). The shell handler, the shortcuts
 * help dialog, the Personalize form and the palette all read this
 * table, so a destination can never be reachable under two keys or
 * listed with a key that does something else. Default keys are unique
 * across the whole registry — in particular `g`+`m` is Messages only;
 * Media moved to `g`+`i` (it previously shared `m` in the
 * Personalize placeholders while the handler always went to Messages).
 */
export interface ShortcutDestination {
  /** Stable id; also the key used in saved personalization shortcuts. */
  id: string;
  path: string;
  labelKey: MessageKey;
  /** Default second key of the `g` sequence. */
  defaultKey: string;
  /** Whether Personalize lets the user rebind this destination. */
  customizable: boolean;
  /** Extra palette search terms (not shown). */
  keywords?: string;
}

export const SHORTCUT_DESTINATIONS: readonly ShortcutDestination[] = [
  { id: "home", path: "/home", labelKey: "nav.homeShort", defaultKey: "h", customizable: true },
  { id: "explore", path: "/explore", labelKey: "nav.explore", defaultKey: "e", customizable: true },
  { id: "search", path: "/search", labelKey: "nav.search", defaultKey: "s", customizable: true },
  { id: "notifications", path: "/notifications", labelKey: "nav.notifications", defaultKey: "n", customizable: true },
  { id: "messages", path: "/messages", labelKey: "nav.messages", defaultKey: "m", customizable: true, keywords: "chat dm groups channels" },
  { id: "bookmarks", path: "/bookmarks", labelKey: "nav.bookmarks", defaultKey: "b", customizable: false },
  { id: "drafts", path: "/drafts", labelKey: "nav.drafts", defaultKey: "r", customizable: false },
  { id: "profile", path: "/profile", labelKey: "nav.profile", defaultKey: "p", customizable: true },
  { id: "live", path: "/live", labelKey: "nav.live", defaultKey: "l", customizable: false },
  { id: "daily", path: "/daily", labelKey: "nav.daily", defaultKey: "y", customizable: false },
  { id: "projects", path: "/projects", labelKey: "nav.projects", defaultKey: "j", customizable: false },
  { id: "friends", path: "/friends", labelKey: "nav.friends", defaultKey: "f", customizable: false },
  { id: "spaces", path: "/spaces", labelKey: "nav.spaces", defaultKey: "a", customizable: false },
  { id: "boards", path: "/boards", labelKey: "nav.boards", defaultKey: "o", customizable: false },
  { id: "studio", path: "/studio", labelKey: "nav.studio", defaultKey: "u", customizable: false, keywords: "statistics creator" },
  { id: "feeds", path: "/feeds", labelKey: "nav.feeds", defaultKey: "d", customizable: false },
  { id: "events", path: "/events", labelKey: "nav.events", defaultKey: "t", customizable: false },
  { id: "local", path: "/local", labelKey: "nav.local", defaultKey: "w", customizable: false },
  { id: "ask", path: "/ask", labelKey: "nav.ask", defaultKey: "q", customizable: false },
  { id: "time-capsule", path: "/time-capsule", labelKey: "nav.timeCapsule", defaultKey: "k", customizable: false },
  { id: "common-ground", path: "/common-ground", labelKey: "nav.commonGround", defaultKey: "g", customizable: false, keywords: "interests groups" },
  { id: "common", path: "/common", labelKey: "beta5.navCommon", defaultKey: "c", customizable: true },
  { id: "media", path: "/media", labelKey: "beta5.navMedia", defaultKey: "i", customizable: true },
  { id: "status", path: "/status", labelKey: "nav.status", defaultKey: "v", customizable: false },
  { id: "personalize", path: "/personalize", labelKey: "beta5.navPersonalize", defaultKey: "x", customizable: false },
  { id: "settings", path: "/settings", labelKey: "nav.settings", defaultKey: "z", customizable: false },
] as const;

export const CUSTOMIZABLE_SHORTCUTS = SHORTCUT_DESTINATIONS.filter(
  (destination) => destination.customizable,
);

/** Saved personalization shape: destination id -> single key ("" = default). */
export type CustomShortcuts = Record<string, string | undefined>;

export function normalizeShortcutKey(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** Effective second key for a destination (custom binding or default). */
export function effectiveShortcutKey(
  destination: ShortcutDestination,
  custom: CustomShortcuts = {},
): string {
  const bound = destination.customizable
    ? normalizeShortcutKey(custom[destination.id])
    : "";
  return bound || destination.defaultKey;
}

/**
 * Resolve a `g`-sequence key to exactly one destination, or null.
 * Legacy saved bindings can still contain duplicates (they were never
 * validated); resolution is deterministic — the first destination in
 * registry order wins, so `g`+`m` always means Messages even if an old
 * saved profile also bound Media to `m`.
 */
export function resolveGoShortcut(
  key: string,
  custom: CustomShortcuts = {},
): ShortcutDestination | null {
  const normalized = normalizeShortcutKey(key);
  if (!normalized) return null;
  return (
    SHORTCUT_DESTINATIONS.find(
      (destination) => effectiveShortcutKey(destination, custom) === normalized,
    ) ?? null
  );
}

export type ShortcutError =
  | { kind: "invalid"; key: string }
  | { kind: "conflict"; key: string; conflictsWith: ShortcutDestination };

/**
 * Validate a full set of custom bindings for the Personalize form.
 * A binding conflicts when its effective key equals another
 * destination's effective key (custom or default, customizable or
 * not), so saving can never create an ambiguous `g` sequence.
 * Returns errors keyed by destination id; empty object means valid.
 */
export function validateCustomShortcuts(
  custom: CustomShortcuts,
): Record<string, ShortcutError> {
  const errors: Record<string, ShortcutError> = {};
  for (const destination of CUSTOMIZABLE_SHORTCUTS) {
    const bound = normalizeShortcutKey(custom[destination.id]);
    if (!bound) continue;
    if (!/^[a-z0-9]$/.test(bound)) {
      errors[destination.id] = { kind: "invalid", key: bound };
      continue;
    }
    const conflictsWith = SHORTCUT_DESTINATIONS.find(
      (other) =>
        other.id !== destination.id &&
        effectiveShortcutKey(other, custom) === bound,
    );
    if (conflictsWith) {
      errors[destination.id] = { kind: "conflict", key: bound, conflictsWith };
    }
  }
  return errors;
}

/**
 * True when the event target is a place the user types into: input,
 * textarea, select, a contenteditable region (including descendants),
 * or an ARIA textbox/searchbox/combobox. Global single-key and
 * `g`-sequence shortcuts must never fire from these.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  // Walk up: descendants of a contenteditable region are editable too,
  // and isContentEditable is not inherited in every engine.
  for (let node: HTMLElement | null = target; node; node = node.parentElement) {
    if (node.isContentEditable) return true;
  }
  const editable = target.closest(
    "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='searchbox'], [role='combobox']",
  );
  return editable !== null;
}

export interface ShortcutEventLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  /** IME composition in progress (also reported as key "Process"/229). */
  isComposing?: boolean;
  keyCode?: number;
  target?: EventTarget | null;
}

/**
 * Whether a keydown must be ignored by the global shortcut handler:
 * modifier chords (browser/OS shortcuts), IME composition, and typing
 * in editable fields. Escape is handled by dialogs themselves and is
 * not a typing shortcut, so it passes even from inputs.
 */
export function shouldIgnoreShortcutEvent(event: ShortcutEventLike): boolean {
  if (event.isComposing || event.key === "Process" || event.keyCode === 229) {
    return true;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return true;
  if (event.key !== "Escape" && isEditableTarget(event.target ?? null)) {
    return true;
  }
  return false;
}
