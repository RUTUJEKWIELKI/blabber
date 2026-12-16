/**
 * Beta 5+6 client helpers (docs/beta5-6.md): personalization application,
 * time inputs, journal calendar, media editor geometry, import parsing.
 * Pure where possible; DOM touches are guarded.
 */
import { accentPresetForHex } from "./preferences";

export type Personalization = {
  theme: { primary?: string; background?: string; radius?: number };
  autoTheme: boolean;
  lightStartMin: number;
  darkStartMin: number;
  sidebar: { order?: string[]; hidden?: string[] };
  defaultPage: string;
  hiddenModules: string[];
  shortcuts: Record<string, string>;
};

export const DEFAULT_PERSONALIZATION: Personalization = {
  theme: {}, autoTheme: false, lightStartMin: 420, darkStartMin: 1140,
  sidebar: { order: [], hidden: [] }, defaultPage: "home",
  hiddenModules: [], shortcuts: {},
};

export function minuteToTime(minute: number | null): string {
  if (minute === null) return "";
  const m = ((minute % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function timeToMinute(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]); const min = Number(match[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

export function localMinute(now: Date = new Date()): number {
  return now.getHours() * 60 + now.getMinutes();
}

export function inMinuteWindow(minute: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function autoThemeAt(minute: number, lightStartMin: number, darkStartMin: number): "light" | "dark" {
  return inMinuteWindow(minute, lightStartMin, darkStartMin) ? "light" : "dark";
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Fingerprint of the theme fields gated by the redesign suppression. */
export function personalizationThemeFingerprint(prefs: Personalization): string {
  return JSON.stringify({
    primary: prefs.theme.primary ?? null,
    background: prefs.theme.background ?? null,
    autoTheme: prefs.autoTheme,
    lightStartMin: prefs.lightStartMin,
    darkStartMin: prefs.darkStartMin,
  });
}

/** Milliseconds until the next auto-theme boundary (light/dark start). */
export function msUntilAutoThemeBoundary(
  now: Date,
  lightStartMin: number,
  darkStartMin: number,
): number {
  const minute = localMinute(now);
  const secondsIntoMinute = now.getSeconds() * 1000 + now.getMilliseconds();
  const deltas = [lightStartMin, darkStartMin].map((boundary) => {
    const diff = (((boundary - minute) % 1440) + 1440) % 1440;
    return (diff === 0 ? 1440 : diff) * 60_000 - secondsIntoMinute;
  });
  return Math.max(1_000, Math.min(...deltas) + 250);
}

const THEME_VARS = [
  "--primary", "--primary-hover", "--primary-foreground", "--primary-text", "--ring",
  "--sidebar-primary", "--sidebar-primary-foreground", "--sidebar-ring",
  "--background", "--radius",
] as const;

/** Remove every inline personalization variable (account switch/reset). */
export function clearPersonalizationTheme(root: HTMLElement = document.documentElement) {
  for (const property of THEME_VARS) root.style.removeProperty(property);
  delete root.dataset.hiddenModules;
}

/** Readable foreground (white/ink) for a custom accent hex. */
export function accentForeground(hex: string): "#FFFFFF" | "#101828" {
  const value = hex.replace("#", "");
  const channel = (offset: number) => {
    const srgb = parseInt(value.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance > 0.35 ? "#101828" : "#FFFFFF";
}

/**
 * Apply synced personalization to <html>: custom accent/background CSS
 * variables, corner radius token, hidden-module dataset. Returns the
 * auto-theme choice when autoTheme is on (caller feeds next-themes).
 *
 * One accent source of truth: a preset hex delegates to the
 * data-accent stylesheet (which owns light/dark variants) instead of
 * an inline variable; a custom hex sets primary, hover, ring and the
 * sidebar twins together so buttons, focus rings and badges cannot
 * disagree about the accent colour.
 */
export function applyPersonalization(
  prefs: Personalization,
  root: HTMLElement = document.documentElement,
  now: Date = new Date(),
): "light" | "dark" | null {
  const preset = accentPresetForHex(prefs.theme.primary);
  if (preset) {
    root.dataset.accent = preset;
    for (const property of THEME_VARS.slice(0, 8)) root.style.removeProperty(property);
  } else if (prefs.theme.primary && HEX.test(prefs.theme.primary)) {
    const primary = prefs.theme.primary;
    const foreground = accentForeground(primary);
    root.style.setProperty("--primary", primary);
    root.style.setProperty("--primary-hover", `color-mix(in srgb, ${primary} 88%, black)`);
    root.style.setProperty("--primary-foreground", foreground);
    // Text variant follows the custom hue in both themes: darkened
    // on light surfaces, lightened on dark ones (color-scheme is set
    // by the theme tokens, so light-dark() tracks the toggle).
    root.style.setProperty(
      "--primary-text",
      `light-dark(color-mix(in srgb, ${primary} 70%, black), color-mix(in srgb, ${primary} 75%, white))`,
    );
    root.style.setProperty("--ring", primary);
    root.style.setProperty("--sidebar-primary", primary);
    root.style.setProperty("--sidebar-primary-foreground", foreground);
    root.style.setProperty("--sidebar-ring", primary);
  } else {
    for (const property of THEME_VARS.slice(0, 8)) root.style.removeProperty(property);
  }
  if (prefs.theme.background && HEX.test(prefs.theme.background)) {
    root.style.setProperty("--background", prefs.theme.background);
  } else root.style.removeProperty("--background");
  if (typeof prefs.theme.radius === "number") {
    root.style.setProperty("--radius", `${Math.min(24, Math.max(0, prefs.theme.radius))}px`);
  } else root.style.removeProperty("--radius");
  root.dataset.hiddenModules = prefs.hiddenModules.join(" ");
  return prefs.autoTheme
    ? autoThemeAt(localMinute(now), prefs.lightStartMin, prefs.darkStartMin)
    : null;
}

/** Validate imported personalization JSON; null when shape is wrong. */
export function parsePersonalizationImport(
  text: string,
  validate?: (source: Record<string, unknown>) => boolean,
): Personalization | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    if (validate && !validate(raw)) return null;
    const theme = (raw.theme ?? {}) as Record<string, unknown>;
    const sidebar = (raw.sidebar ?? {}) as Record<string, unknown>;
    const strArr = (v: unknown) => Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string") : [];
    const num = (v: unknown, fallback: number) =>
      typeof v === "number" && Number.isFinite(v) ? v : fallback;
    return {
      theme: {
        ...(typeof theme.primary === "string" && HEX.test(theme.primary) ? { primary: theme.primary } : {}),
        ...(typeof theme.background === "string" && HEX.test(theme.background) ? { background: theme.background } : {}),
        ...(typeof theme.radius === "number" ? { radius: theme.radius } : {}),
      },
      autoTheme: raw.autoTheme === true,
      lightStartMin: num(raw.lightStartMin, 420),
      darkStartMin: num(raw.darkStartMin, 1140),
      sidebar: { order: strArr(sidebar.order), hidden: strArr(sidebar.hidden) },
      defaultPage: typeof raw.defaultPage === "string" ? raw.defaultPage : "home",
      hiddenModules: strArr(raw.hiddenModules),
      shortcuts: Object.fromEntries(
        Object.entries((raw.shortcuts ?? {}) as Record<string, unknown>)
          .filter(([, v]) => typeof v === "string" && v.length >= 1 && v.length <= 3),
      ) as Record<string, string>,
    };
  } catch {
    return null;
  }
}

/** Order sidebar modules: saved order first, then the rest; drop hidden. */
export function orderModules(
  all: readonly string[],
  sidebar: { order?: string[]; hidden?: string[] },
  hiddenModules: readonly string[] = [],
): string[] {
  const hidden = new Set([...(sidebar.hidden ?? []), ...hiddenModules]);
  const ordered = [...(sidebar.order ?? []), ...all]
    .filter((m, i, arr) => all.includes(m) && arr.indexOf(m) === i);
  return ordered.filter((m) => !hidden.has(m));
}

/** Split text into highlighted segments for search results. */
export function highlightSegments(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim().replace(/^[@#]/, "");
  if (!q) return [{ text, hit: false }];
  // Fold case + diacritics char by char, keeping an index map back into
  // the original string so "zolc" highlights "żółć" (A03).
  const foldChar = (ch: string) =>
    ch.toLowerCase().replace("ł", "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  let folded = "";
  const indexMap: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const piece = foldChar(text[i]!);
    for (let j = 0; j < piece.length; j++) indexMap.push(i);
    folded += piece;
  }
  const needle = [...q].map(foldChar).join("");
  if (!needle) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let cursor = 0;
  let from = 0;
  for (;;) {
    const at = folded.indexOf(needle, from);
    if (at === -1) break;
    const start = indexMap[at]!;
    const end = indexMap[at + needle.length - 1]! + 1;
    if (start > cursor) out.push({ text: text.slice(cursor, start), hit: false });
    out.push({ text: text.slice(start, end), hit: true });
    cursor = end;
    from = at + needle.length;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), hit: false });
  return out.length ? out : [{ text, hit: false }];
}

/** Calendar grid for a month: weeks of day numbers (0 = padding). */
export function calendarGrid(year: number, month: number): number[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Monday-first
  const cells = [...Array(lead).fill(0), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(0);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** Entry counts per day-of-month for journal entries in that month. */
export function journalDayCounts(
  entries: readonly { entryDate: string }[],
  year: number,
  month: number,
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const entry of entries) {
    const at = new Date(entry.entryDate);
    if (at.getUTCFullYear() === year && at.getUTCMonth() + 1 === month) {
      counts.set(at.getUTCDate(), (counts.get(at.getUTCDate()) ?? 0) + 1);
    }
  }
  return counts;
}

/* ---------------- Media editor geometry ---------------- */

export type CropRatio = "free" | "1:1" | "16:9" | "4:5";
export const CROP_RATIOS: Record<CropRatio, number | null> = {
  free: null, "1:1": 1, "16:9": 16 / 9, "4:5": 4 / 5,
};

/** Center-crop rectangle for a target aspect ratio. */
export function cropRect(
  width: number, height: number, ratio: CropRatio,
): { x: number; y: number; width: number; height: number } {
  const target = CROP_RATIOS[ratio];
  if (!target || width <= 0 || height <= 0) return { x: 0, y: 0, width, height };
  const current = width / height;
  if (current > target) {
    const w = Math.round(height * target);
    return { x: Math.round((width - w) / 2), y: 0, width: w, height };
  }
  const h = Math.round(width / target);
  return { x: 0, y: Math.round((height - h) / 2), width, height: h };
}

export type PhotoFilters = {
  brightness: number; contrast: number; saturation: number;
  grayscale: number; sepia: number;
};
export const DEFAULT_FILTERS: PhotoFilters = {
  brightness: 100, contrast: 100, saturation: 100, grayscale: 0, sepia: 0,
};

export function canvasFilter(f: PhotoFilters): string {
  return `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturation}%) grayscale(${f.grayscale}%) sepia(${f.sepia}%)`;
}

/** Download a JSON payload as a file (export actions). */
export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
