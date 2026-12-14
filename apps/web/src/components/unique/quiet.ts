import { useEffect, useState } from "react";

import { getAccountScope, PREFERENCES_EVENT } from "@/lib/preferences";

/**
 * Quiet Mode client state (Etap 4, docs/unique.md).
 *
 * Preferences live in UserUniquePrefs on the server and are mirrored to
 * localStorage so post-card/post-feed/home/explore can react instantly
 * (and offline) without a query. The settings section writes both;
 * useQuietPrefsSync pulls the server copy once per mount of a surface
 * that cares. Schedule/limit logic mirrors lib/unique on the API side
 * (the web bundle cannot import API runtime code).
 */

export type QuietPrefs = {
  quietEnabled: boolean;
  quietHideStats: boolean;
  quietNoRecommendations: boolean;
  quietChronological: boolean;
  quietNoInfiniteScroll: boolean;
  quietStartMin: number | null;
  quietEndMin: number | null;
  quietDailyLimitMin: number | null;
};

export const DEFAULT_QUIET_PREFS: QuietPrefs = {
  quietEnabled: false,
  quietHideStats: true,
  quietNoRecommendations: true,
  quietChronological: true,
  quietNoInfiniteScroll: true,
  quietStartMin: null,
  quietEndMin: null,
  quietDailyLimitMin: null,
};

const PREFS_KEY = "incommon:quiet-prefs";
const USAGE_KEY = "incommon:quiet-usage";

export function parseQuietPrefs(raw: string | null): QuietPrefs {
  if (!raw) return { ...DEFAULT_QUIET_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<QuietPrefs>;
    const minute = (v: unknown) =>
      typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1439 ? v : null;
    return {
      quietEnabled: parsed.quietEnabled === true,
      quietHideStats: parsed.quietHideStats !== false,
      quietNoRecommendations: parsed.quietNoRecommendations !== false,
      quietChronological: parsed.quietChronological !== false,
      quietNoInfiniteScroll: parsed.quietNoInfiniteScroll !== false,
      quietStartMin: minute(parsed.quietStartMin),
      quietEndMin: minute(parsed.quietEndMin),
      quietDailyLimitMin:
        typeof parsed.quietDailyLimitMin === "number" && parsed.quietDailyLimitMin > 0
          ? Math.floor(parsed.quietDailyLimitMin)
          : null,
    };
  } catch {
    return { ...DEFAULT_QUIET_PREFS };
  }
}

/**
 * The mirror is account-bound: it is stored with its owner's id and
 * only read back for that same account, so switching accounts never
 * applies the previous account's Quiet settings (counters included).
 * Legacy unowned mirrors are ignored; the shell re-syncs from the
 * server on mount.
 */
export function parseQuietMirror(
  raw: string | null,
  ownerId: string | null,
): QuietPrefs {
  if (!raw || !ownerId) return { ...DEFAULT_QUIET_PREFS };
  try {
    const parsed = JSON.parse(raw) as { ownerId?: unknown; prefs?: unknown };
    if (parsed.ownerId !== ownerId || !parsed.prefs) return { ...DEFAULT_QUIET_PREFS };
    return parseQuietPrefs(JSON.stringify(parsed.prefs));
  } catch {
    return { ...DEFAULT_QUIET_PREFS };
  }
}

export function getQuietPrefs(ownerId: string | null = getAccountScope()): QuietPrefs {
  try {
    return parseQuietMirror(window.localStorage.getItem(PREFS_KEY), ownerId);
  } catch {
    return { ...DEFAULT_QUIET_PREFS };
  }
}

export function setQuietPrefs(
  prefs: QuietPrefs,
  ownerId: string | null = getAccountScope(),
) {
  try {
    if (!ownerId) return;
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({ ownerId, prefs }));
    window.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: { key: PREFS_KEY } }));
  } catch {
    // Storage unavailable; server copy still holds the preference.
  }
}

/** Quiet fields as returned by unique.prefs (server copy). */
export function quietPrefsFromServer(data: QuietPrefs): QuietPrefs {
  return {
    quietEnabled: data.quietEnabled,
    quietHideStats: data.quietHideStats,
    quietNoRecommendations: data.quietNoRecommendations,
    quietChronological: data.quietChronological,
    quietNoInfiniteScroll: data.quietNoInfiniteScroll,
    quietStartMin: data.quietStartMin,
    quietEndMin: data.quietEndMin,
    quietDailyLimitMin: data.quietDailyLimitMin,
  };
}

/**
 * Sub-options (hide counters, no recommendations, ...) only take
 * effect while Quiet is active: master on, or a schedule that will
 * turn it on. With neither, they are disabled in settings instead
 * of showing "On" while counters stay visible.
 */
export function quietSubOptionsDisabled(prefs: QuietPrefs): boolean {
  const scheduleSet = prefs.quietStartMin !== null && prefs.quietEndMin !== null;
  return !prefs.quietEnabled && !scheduleSet;
}

/** Mirror of the API-side window check (overnight wrap included). */
export function minuteInQuietWindow(
  minuteOfDay: number,
  startMin: number | null,
  endMin: number | null,
): boolean {
  if (startMin === null || endMin === null) return false;
  const minute = ((minuteOfDay % 1440) + 1440) % 1440;
  if (startMin === endMin) return true;
  if (startMin < endMin) return minute >= startMin && minute < endMin;
  return minute >= startMin || minute < endMin;
}

export function isQuietActive(prefs: QuietPrefs, now: Date = new Date()): boolean {
  if (prefs.quietEnabled) return true;
  return minuteInQuietWindow(
    now.getHours() * 60 + now.getMinutes(),
    prefs.quietStartMin,
    prefs.quietEndMin,
  );
}

/**
 * Reactive quiet state: re-reads localStorage on preference changes and
 * re-checks the schedule every minute so a window starting/ending takes
 * effect without a reload.
 */
export function useQuiet(): { prefs: QuietPrefs; active: boolean } {
  const [prefs, setPrefs] = useState<QuietPrefs>(() =>
    typeof window === "undefined" ? { ...DEFAULT_QUIET_PREFS } : getQuietPrefs(),
  );
  const [, setTick] = useState(0);
  useEffect(() => {
    const refresh = () => setPrefs(getQuietPrefs());
    refresh();
    window.addEventListener(PREFERENCES_EVENT, refresh);
    const timer = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => {
      window.removeEventListener(PREFERENCES_EVENT, refresh);
      window.clearInterval(timer);
    };
  }, []);
  return { prefs, active: isQuietActive(prefs) };
}

/* ------------------------------------------------------------------ */
/* Daily usage counter (localStorage, per local calendar day)          */
/* ------------------------------------------------------------------ */

type Usage = { day: string; minutes: number };

function todayKey(now: Date = new Date()): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

export function getQuietUsedMinutes(now: Date = new Date()): number {
  try {
    const raw = window.localStorage.getItem(USAGE_KEY);
    if (!raw) return 0;
    const usage = JSON.parse(raw) as Usage;
    return usage.day === todayKey(now) ? Math.max(0, Math.floor(usage.minutes)) : 0;
  } catch {
    return 0;
  }
}

function addQuietUsedMinute() {
  try {
    const minutes = getQuietUsedMinutes() + 1;
    window.localStorage.setItem(
      USAGE_KEY,
      JSON.stringify({ day: todayKey(), minutes } satisfies Usage),
    );
    window.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: { key: USAGE_KEY } }));
  } catch {
    // Counter is best-effort.
  }
}

/**
 * Counts whole minutes while the tab is visible. Mounted by PostFeed
 * (the main consumption surface) — see docs/unique.md limitations.
 */
export function useQuietUsageTracker() {
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") addQuietUsedMinute();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
}

export function useQuietUsedMinutes(): number {
  const [minutes, setMinutes] = useState(() =>
    typeof window === "undefined" ? 0 : getQuietUsedMinutes(),
  );
  useEffect(() => {
    const refresh = () => setMinutes(getQuietUsedMinutes());
    refresh();
    window.addEventListener(PREFERENCES_EVENT, refresh);
    return () => window.removeEventListener(PREFERENCES_EVENT, refresh);
  }, []);
  return minutes;
}
