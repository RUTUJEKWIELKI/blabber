import { translate } from "./i18n";
import { getLanguage, type LanguagePreference } from "./preferences";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/**
 * Shared locale formatting (A26/A28). Every date, time and number the
 * UI shows goes through here (or translate()'s count interpolation) so
 * the format always follows the interface language — never the
 * browser/OS locale — and decimal/group separators, plural forms and
 * relative-time boundaries behave identically everywhere.
 */

/**
 * Relative time ("just now", "5 minutes ago", ...) or a short date,
 * formatted with Intl in the given language (default: the stored UI
 * language preference). Boundaries truncate toward zero, so 59s is
 * "just now", 60s is "1 minute ago", 59m stays minutes, 60m becomes
 * "1 hour ago", 23h stays hours and 24h becomes "yesterday" — never
 * "60 minutes ago" / "24 hours ago".
 */
export function formatRelativeTime(
  isoDate: string,
  language: LanguagePreference = getLanguage(),
  now: number = Date.now(),
): string {
  const timestamp = new Date(isoDate).getTime();
  if (Number.isNaN(timestamp)) return "";

  const diff = timestamp - now;
  const absolute = Math.abs(diff);

  if (absolute < minute) return translate(language, "common.justNow");

  const formatter = new Intl.RelativeTimeFormat(language, { numeric: "auto" });

  if (absolute < hour) return formatter.format(Math.trunc(diff / minute), "minute");
  if (absolute < day) return formatter.format(Math.trunc(diff / hour), "hour");
  if (absolute < 7 * day) return formatter.format(Math.trunc(diff / day), "day");

  return formatDate(timestamp, language);
}

export function formatJoinedDate(
  isoDate: string,
  language: LanguagePreference = getLanguage(),
): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(language, { month: "long", year: "numeric" });
}

/** Full date+time for title attributes and absolute timestamps. */
export function formatDateTime(
  value: string | Date | number,
  language: LanguagePreference = getLanguage(),
  options: Intl.DateTimeFormatOptions = {},
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(language, options);
}

/** Short date+time, e.g. post timestamps in absolute mode. */
export function formatShortDateTime(
  value: string | Date | number,
  language: LanguagePreference = getLanguage(),
  options: Intl.DateTimeFormatOptions = {},
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(language, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    ...options,
  });
}

export function formatDate(
  value: string | Date | number,
  language: LanguagePreference = getLanguage(),
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(language, options);
}

/**
 * A calendar day given as `YYYY-MM-DD` (chart buckets, activity ranges).
 * Such strings parse as UTC midnight, so formatting them in a timezone
 * west of UTC would show the previous day; pinning timeZone:"UTC"
 * keeps the labelled day identical for every viewer. Invalid input
 * returns "".
 */
export function formatDateOnly(
  value: string,
  language: LanguagePreference = getLanguage(),
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return formatDate(value, language, options);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (
    date.getUTCFullYear() !== Number(match[1]) ||
    date.getUTCMonth() !== Number(match[2]) - 1 ||
    date.getUTCDate() !== Number(match[3])
  ) {
    return "";
  }
  return date.toLocaleDateString(language, { ...options, timeZone: "UTC" });
}

export function formatTime(
  value: string | Date | number,
  language: LanguagePreference = getLanguage(),
  options: Intl.DateTimeFormatOptions = {},
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(language, options);
}

/** Plain number with locale group/decimal separators (1 234,5 vs 1,234.5). */
export function formatNumberValue(
  value: number,
  language: LanguagePreference = getLanguage(),
  options: Intl.NumberFormatOptions = {},
): string {
  if (!Number.isFinite(value)) return "";
  return new Intl.NumberFormat(language, options).format(value);
}

/** Compact count for post actions etc. (1.2K / 1,2 tys.). */
export function formatCompactNumber(
  value: number,
  language: LanguagePreference = getLanguage(),
): string {
  if (!Number.isFinite(value)) return "";
  return new Intl.NumberFormat(language, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

/** Ratio (0..1) as a locale percent. */
export function formatPercent(
  ratio: number,
  language: LanguagePreference = getLanguage(),
  maximumFractionDigits = 0,
): string {
  if (!Number.isFinite(ratio)) return "";
  return new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits,
  }).format(ratio);
}

/**
 * Normalize a hex colour for display/storage: one canonical uppercase
 * `#RRGGBB` form (A29 — Personalize showed `#149bf3` from the colour
 * input next to `#F7F8FA` placeholders). Accepts `#rgb`/`#rrggbb` with
 * or without `#`, any case; returns null for anything else. Note
 * `<input type="color">` values must stay lowercase — lowercase this
 * result for that attribute only.
 */
export function normalizeHexColor(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(value.trim());
  if (!match) return null;
  const hex = match[1]!.toUpperCase();
  const expanded =
    hex.length === 3 ? hex.split("").map((char) => char + char).join("") : hex;
  return `#${expanded}`;
}

/**
 * Human device name from a raw User-Agent (A26): "Chrome on Windows",
 * "Safari on iPhone" — never the raw UA string. Returns null when
 * nothing recognizable is present so callers show their localized
 * "unknown device" label. Browser/OS names are proper nouns and are
 * not translated; the joining word is the caller's concern, so this
 * returns the parts.
 */
export function parseUserAgent(
  userAgent: string | null | undefined,
): { browser: string | null; os: string | null } {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\/|Chromium\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Macintosh|Mac OS X/.test(ua)
            ? "macOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  return { browser, os };
}

/** Localized device label for session lists; never raw UA or IP. */
export function formatDeviceName(
  userAgent: string | null | undefined,
  language: LanguagePreference = getLanguage(),
): string {
  const { browser, os } = parseUserAgent(userAgent);
  if (browser && os) return translate(language, "settings.deviceOn", { browser, os });
  return browser ?? os ?? translate(language, "settings.unknownDevice");
}
