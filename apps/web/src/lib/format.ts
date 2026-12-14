import { translate } from "./i18n";
import { getLanguage, type LanguagePreference } from "./preferences";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/**
 * Relative time ("just now", "5 minutes ago", ...) or a short date,
 * formatted with Intl in the given language (default: the stored UI
 * language preference).
 */
export function formatRelativeTime(
  isoDate: string,
  language: LanguagePreference = getLanguage(),
): string {
  const timestamp = new Date(isoDate).getTime();
  if (Number.isNaN(timestamp)) return "";

  const diff = timestamp - Date.now();
  const absolute = Math.abs(diff);

  if (absolute < minute) return translate(language, "common.justNow");

  const formatter = new Intl.RelativeTimeFormat(language, { numeric: "auto" });

  // Truncate toward zero: rounding showed "60 minutes ago" at 59.6m
  // and "24 hours ago" at 23.6h, and aged posts early (1.9m -> 2m).
  if (absolute < hour) return formatter.format(Math.trunc(diff / minute), "minute");
  if (absolute < day) return formatter.format(Math.trunc(diff / hour), "hour");
  if (absolute < 7 * day) return formatter.format(Math.trunc(diff / day), "day");

  return new Date(timestamp).toLocaleDateString(language, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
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
  value: string | Date,
  language: LanguagePreference = getLanguage(),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(language);
}

/** Short date+time, e.g. post timestamps in absolute mode. */
export function formatShortDateTime(
  value: string | Date,
  language: LanguagePreference = getLanguage(),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(language, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDate(
  value: string | Date,
  language: LanguagePreference = getLanguage(),
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(language, options);
}

export function formatTime(
  value: string | Date,
  language: LanguagePreference = getLanguage(),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(language);
}
