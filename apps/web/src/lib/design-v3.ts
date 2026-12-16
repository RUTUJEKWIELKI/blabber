/**
 * Design v3 pure helpers: swipe direction, onboarding state and command
 * palette ranking. Kept free of React/DOM rendering so the rules are
 * unit-testable; storage access is injected or guarded.
 */

import { isDiscussionPath } from "./auth-destination";

export type SwipeDirection = "left" | "right" | "up" | "down" | null;

export interface SwipePoint {
  x: number;
  y: number;
  /** Milliseconds; optional, used to reject slow drags when present. */
  at?: number;
}

export const SWIPE_MIN_DISTANCE = 56;
export const SWIPE_MAX_DURATION_MS = 700;
/** Horizontal/vertical dominance ratio: diagonal scrolls are not swipes. */
export const SWIPE_DOMINANCE = 1.6;

export function swipeDirection(
  start: SwipePoint,
  end: SwipePoint,
  minDistance = SWIPE_MIN_DISTANCE,
): SwipeDirection {
  if (
    start.at !== undefined &&
    end.at !== undefined &&
    end.at - start.at > SWIPE_MAX_DURATION_MS
  ) {
    return null;
  }
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax >= minDistance && ax >= ay * SWIPE_DOMINANCE) return dx < 0 ? "left" : "right";
  if (ay >= minDistance && ay >= ax * SWIPE_DOMINANCE) return dy < 0 ? "up" : "down";
  return null;
}

/** Next index when swiping between tabs; clamps at both ends (no wrap). */
export function swipeTabIndex(current: number, count: number, direction: SwipeDirection): number {
  if (count <= 0) return 0;
  if (direction === "left") return Math.min(current + 1, count - 1);
  if (direction === "right") return Math.max(current - 1, 0);
  return Math.min(Math.max(current, 0), count - 1);
}

// --- Onboarding ---

export const ONBOARDING_KEY = "incommon:onboarding";
export const ONBOARDING_STEPS = ["interests", "profile", "people", "preferences"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export interface OnboardingState {
  status: "pending" | "done" | "dismissed";
  step: number;
}

export function parseOnboardingState(value: string | null): OnboardingState {
  if (!value) return { status: "pending", step: 0 };
  try {
    const parsed = JSON.parse(value) as Partial<OnboardingState>;
    const status =
      parsed.status === "done" || parsed.status === "dismissed" ? parsed.status : "pending";
    const step =
      typeof parsed.step === "number" && Number.isFinite(parsed.step)
        ? Math.min(Math.max(Math.trunc(parsed.step), 0), ONBOARDING_STEPS.length - 1)
        : 0;
    return { status, step };
  } catch {
    return { status: "pending", step: 0 };
  }
}

function storage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getOnboardingState(): OnboardingState {
  return parseOnboardingState(storage()?.getItem(ONBOARDING_KEY) ?? null);
}

export function setOnboardingState(state: OnboardingState): void {
  try {
    storage()?.setItem(ONBOARDING_KEY, JSON.stringify(state));
  } catch {
    // Private mode: onboarding simply re-offers next visit.
  }
}

/**
 * Redirect to onboarding only when we positively know the account has no
 * interests yet and the user has neither finished nor dismissed it.
 * Unknown/error states never redirect, and existing users see it once:
 * dismissing (or finishing) writes the flag above.
 */
export function shouldRedirectToOnboarding(input: {
  pathname: string;
  state: OnboardingState;
  interests: readonly string[] | null | undefined;
}): boolean {
  // Let signed-in readers finish a shared discussion before offering
  // optional setup. Do not mark the wizard as dismissed or persist a URL.
  if (input.pathname === "/onboarding" || isDiscussionPath(input.pathname)) return false;
  if (input.state.status !== "pending") return false;
  if (!input.interests) return false;
  return input.interests.length === 0;
}

// --- Command palette ranking ---

export interface CommandItem {
  id: string;
  label: string;
  keywords?: string;
  group: "pages" | "actions" | "people";
}

/** Case/diacritic-insensitive match score; -1 means no match. */
export function commandScore(query: string, item: CommandItem): number {
  const q = normalize(query);
  if (!q) return 0;
  const label = normalize(item.label);
  const haystack = `${label} ${normalize(item.keywords ?? "")}`;
  if (label === q) return 100;
  if (label.startsWith(q)) return 80;
  if (label.split(" ").some((word) => word.startsWith(q))) return 60;
  if (haystack.includes(q)) return 40;
  // Subsequence fallback (e.g. "ntf" -> notifications).
  let index = 0;
  for (const char of haystack) {
    if (char === q[index]) index += 1;
    if (index === q.length) return 10;
  }
  return -1;
}

export function rankCommands<T extends CommandItem>(query: string, items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, score: commandScore(query, item) }))
    .filter(({ score }) => score >= 0)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}

/** Display order of palette groups; each group renders one header. */
export const COMMAND_GROUP_ORDER: readonly CommandItem["group"][] = [
  "actions",
  "pages",
  "people",
];

/**
 * Ranked commands re-grouped for display (A24): deduplicated by id
 * (first occurrence wins), then ordered by group and, within a group,
 * by match score. Plain score sorting interleaved groups, which made
 * the palette repeat the same group header (Actions … Pages …
 * Actions) and could list a destination twice.
 */
export function groupCommands<T extends CommandItem>(
  query: string,
  items: readonly T[],
): Array<{ group: CommandItem["group"]; items: T[] }> {
  const seen = new Set<string>();
  const unique = items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  const ranked = rankCommands(query, unique);
  return COMMAND_GROUP_ORDER.map((group) => ({
    group,
    items: ranked.filter((item) => item.group === group),
  })).filter((section) => section.items.length > 0);
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

/** Wraps arrow-key selection within a list; returns -1 for an empty list. */
export function moveCommandSelection(current: number, count: number, delta: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : count - 1;
  return (current + delta + count) % count;
}
