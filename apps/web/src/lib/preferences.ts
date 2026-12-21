import { PHOTO_SLOTS, readPhoto, type PhotoSlot } from "./local-wallpaper";

export type FeedDensity = "comfortable" | "compact";
export type ContrastPreference = "normal" | "high";
export type TextSizePreference = "s" | "m" | "l";
export type AccentPreference = "blue" | "clay" | "ink";
export const FULL_LANGUAGES = ["pl", "en", "de", "es", "fr", "uk"] as const;
export const ENTRY_LANGUAGES = [
  "it", "pt-BR", "nl", "cs", "sv", "tr", "ja", "ko",
  "id", "vi", "th", "hi", "ro", "el", "hu", "da", "fi", "nb", "zh-Hans", "zh-Hant",
] as const;
export const SUPPORTED_LANGUAGES = [...FULL_LANGUAGES, ...ENTRY_LANGUAGES] as const;
export type LanguagePreference = (typeof SUPPORTED_LANGUAGES)[number];

/** Native names, shown in the language selector regardless of UI language. */
export const LANGUAGE_NAMES: Record<LanguagePreference, string> = {
  pl: "Polski",
  en: "English",
  de: "Deutsch",
  es: "Español",
  fr: "Français",
  uk: "Українська",
  it: "Italiano",
  "pt-BR": "Português (Brasil)",
  nl: "Nederlands",
  cs: "Čeština",
  sv: "Svenska",
  tr: "Türkçe",
  ja: "日本語",
  ko: "한국어",
  id: "Bahasa Indonesia",
  vi: "Tiếng Việt",
  th: "ไทย",
  hi: "हिन्दी",
  ro: "Română",
  el: "Ελληνικά",
  hu: "Magyar",
  da: "Dansk",
  fi: "Suomi",
  nb: "Norsk bokmål",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
};

export function isSupportedLanguage(value: string): value is LanguagePreference {
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/**
 * Pick the first supported language from BCP-47 tags (prefix match, so
 * "de-AT" -> "de"). Falls back to English.
 */
export function detectLanguage(candidates: readonly string[] | undefined | null): LanguagePreference {
  for (const candidate of candidates ?? []) {
    const [prefix = "", subtag] = candidate.toLowerCase().split("-");
    // Prefer a requested script over the region. Without a script, use
    // Traditional for Taiwan, Hong Kong and Macao; Simplified elsewhere.
    if (prefix === "zh") {
      return subtag === "hant" || subtag === "tw" || subtag === "hk" || subtag === "mo"
        ? "zh-Hant"
        : "zh-Hans";
    }
    if (prefix === "no") return "nb";
    // A single Portuguese variant is available. Preserve its regional
    // tag for formatting, document language and the saved preference.
    if (prefix === "pt") return "pt-BR";
    if (isSupportedLanguage(prefix)) return prefix;
  }
  return "en";
}
export type TimeFormatPreference = "relative" | "absolute";

/** Fired on `window` after any preference changes; detail is `{ key }`. */
export const PREFERENCES_EVENT = "incommon:preferences";

const KEYS = {
  density: "incommon:feed-density",
  contrast: "incommon:contrast",
  textSize: "incommon:text-size",
  reduceMotion: "incommon:reduce-motion",
  accent: "incommon:accent",
  wallpaper: "incommon:wallpaper",
  wallpaperEnabled: "incommon:wallpaper-enabled",
  language: "incommon:language",
  timeFormat: "incommon:time-format",
  soundNotifications: "incommon:sound-notifications",
  readPosts: "incommon:read-posts",
  feedTab: "incommon:feed-tab",
  scrollPrefix: "incommon:scroll:",
} as const;

export const MAX_READ_POSTS = 500;

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    if (key === KEYS.language) volatileLanguage = undefined;
  } catch {
    // Keep an explicit selection usable on pages where storage is blocked.
    if (key === KEYS.language && isSupportedLanguage(value)) volatileLanguage = value;
  }
  try {
    window.dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: { key } }));
  } catch {
    // Non-browser environment; nothing to notify.
  }
}

// --- Parsers (pure; unknown input falls back to the default) ---

export function parseFeedDensity(value: string | null): FeedDensity {
  return value === "compact" ? "compact" : "comfortable";
}

export function parseContrast(value: string | null): ContrastPreference {
  return value === "high" ? "high" : "normal";
}

export function parseTextSize(value: string | null): TextSizePreference {
  return value === "s" || value === "l" ? value : "m";
}

export function parseAccent(value: string | null): AccentPreference {
  // Legacy stored "green" (and anything unknown) is the blue default:
  // no stored value may repaint primary with the old green accent.
  return value === "clay" || value === "ink" ? value : "blue";
}

export function parseLanguage(
  value: string | null,
  candidates?: readonly string[] | null,
): LanguagePreference {
  if (value && isSupportedLanguage(value)) return value;
  if (candidates) return detectLanguage(candidates);
  try {
    const nav = window.navigator;
    return detectLanguage(nav.languages?.length ? nav.languages : [nav.language]);
  } catch {
    return "en";
  }
}

export function parseTimeFormat(value: string | null): TimeFormatPreference {
  return value === "absolute" ? "absolute" : "relative";
}

export function parseBoolean(value: string | null, fallback: boolean): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

export function parseReadPostIds(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const ids = parsed.filter((id): id is string => typeof id === "string" && id.length > 0);
    return [...new Set(ids)].slice(-MAX_READ_POSTS);
  } catch {
    return [];
  }
}

// Browser-only wallpaper. Never include it in account personalization.
export const WALLPAPERS = ["aurora", "lagoon", "sunset", "dusk", "strafes", "plain"] as const;
export type Wallpaper = (typeof WALLPAPERS)[number] | PhotoSlot;

export function getWallpaper(): Wallpaper {
  const saved = read(KEYS.wallpaper);
  if (saved === "bridge") return "strafes";
  const slot = PHOTO_SLOTS.find(id => saved === id);
  if (slot && readPhoto(slot)) return slot;
  return WALLPAPERS.find(value => value === saved) ?? WALLPAPERS[0];
}

export function isWallpaperEnabled() {
  return read(KEYS.wallpaperEnabled) === "true";
}

function applyWallpaper(value: Wallpaper | "off") {
  const root = document.documentElement;
  const slot = PHOTO_SLOTS.find(id => id === value);
  const photo = slot && readPhoto(slot);
  if (photo) root.style.setProperty("--wallpaper", 'url("' + photo + '")');
  else root.style.removeProperty("--wallpaper");
  root.dataset.wallpaper = value;
}

export function setWallpaperEnabled(enabled: boolean) {
  applyWallpaper(enabled ? getWallpaper() : "off");
  write(KEYS.wallpaperEnabled, String(enabled));
}

export function setWallpaper(value: Wallpaper) {
  applyWallpaper(value);
  write(KEYS.wallpaper, value);
  if (!isWallpaperEnabled()) write(KEYS.wallpaperEnabled, "true");
}

// --- Feed density (existing API, unchanged behaviour) ---

export function getFeedDensity(): FeedDensity {
  return parseFeedDensity(read(KEYS.density));
}

export function setFeedDensity(density: FeedDensity) {
  write(KEYS.density, density);
  document.documentElement.dataset.density = density;
}

export function applyStoredDensity() {
  document.documentElement.dataset.density = getFeedDensity();
}

// --- Contrast ---

export function getContrast(): ContrastPreference {
  return parseContrast(read(KEYS.contrast));
}

export function setContrast(contrast: ContrastPreference) {
  write(KEYS.contrast, contrast);
  document.documentElement.dataset.contrast = contrast;
}

// --- Text size ---

export function getTextSize(): TextSizePreference {
  return parseTextSize(read(KEYS.textSize));
}

export function setTextSize(textSize: TextSizePreference) {
  write(KEYS.textSize, textSize);
  document.documentElement.dataset.textSize = textSize;
}

// --- Reduce motion (defaults to the OS setting until explicitly chosen) ---

export function getReduceMotion(systemPreference?: boolean): boolean {
  const stored = read(KEYS.reduceMotion);
  if (stored !== null) return parseBoolean(stored, false);
  if (systemPreference !== undefined) return systemPreference;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function setReduceMotion(reduceMotion: boolean) {
  write(KEYS.reduceMotion, String(reduceMotion));
  document.documentElement.dataset.reduceMotion = String(reduceMotion);
}

// --- Accent ---

export function getAccent(): AccentPreference {
  return parseAccent(read(KEYS.accent));
}

/** Preset accent hexes (light-theme primary; CSS owns dark variants). */
export const ACCENT_PRESET_HEX: Record<AccentPreference, string> = {
  blue: "#149bf3",
  clay: "#b34700",
  ink: "#101828",
};

/** Preset matching a synced personalization hex, if any. */
export function accentPresetForHex(hex: string | undefined | null): AccentPreference | null {
  if (!hex) return null;
  const normalized = hex.trim().toLowerCase();
  for (const [preset, value] of Object.entries(ACCENT_PRESET_HEX)) {
    if (value === normalized) return preset as AccentPreference;
  }
  return null;
}

export function setAccent(accent: AccentPreference) {
  write(KEYS.accent, accent);
  const root = document.documentElement;
  root.dataset.accent = accent;
  // A preset choice must win over a previously applied custom
  // personalization accent (inline custom properties beat the
  // data-accent stylesheet rules), otherwise Settings shows the
  // preset while buttons keep the custom colour.
  for (const property of [
    "--primary",
    "--primary-hover",
    "--primary-foreground",
    "--primary-text",
    "--ring",
    "--sidebar-primary",
    "--sidebar-primary-foreground",
    "--sidebar-ring",
  ]) {
    root.style.removeProperty(property);
  }
}

// --- Language ---

let volatileLanguage: LanguagePreference | undefined;

export function getLanguage(): LanguagePreference {
  return volatileLanguage ?? parseLanguage(read(KEYS.language));
}

export function setLanguage(language: LanguagePreference) {
  write(KEYS.language, language);
  document.documentElement.lang = language;
}

// --- Time format ---

export function getTimeFormat(): TimeFormatPreference {
  return parseTimeFormat(read(KEYS.timeFormat));
}

export function setTimeFormat(timeFormat: TimeFormatPreference) {
  write(KEYS.timeFormat, timeFormat);
}

// --- Sound notifications (off by default) ---

export function getSoundNotifications(): boolean {
  return parseBoolean(read(KEYS.soundNotifications), false);
}

export function setSoundNotifications(enabled: boolean) {
  write(KEYS.soundNotifications, String(enabled));
}

/**
 * Short, quiet two-note chime via WebAudio. No-ops (returns false) unless
 * the sound-notifications preference is on. Never throws.
 */
export function playNotificationSound(): boolean {
  if (!getSoundNotifications()) return false;
  try {
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return false;
    const context = new AudioCtor();
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.04, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.35);
    gain.connect(context.destination);
    for (const [frequency, offset] of [
      [880, 0],
      [659.25, 0.12],
    ] as const) {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start(context.currentTime + offset);
      oscillator.stop(context.currentTime + offset + 0.25);
    }
    window.setTimeout(() => void context.close().catch(() => undefined), 600);
    return true;
  } catch {
    return false;
  }
}

// --- Read posts (local only, capped) ---

export function getReadPostIds(): string[] {
  return parseReadPostIds(read(KEYS.readPosts));
}

export function isPostRead(postId: string): boolean {
  return getReadPostIds().includes(postId);
}

export function markPostRead(postId: string) {
  if (!postId) return;
  const ids = getReadPostIds().filter((id) => id !== postId);
  ids.push(postId);
  write(KEYS.readPosts, JSON.stringify(ids.slice(-MAX_READ_POSTS)));
}

export function clearReadPosts() {
  write(KEYS.readPosts, "[]");
}

// --- Feed tab + scroll position memory ---

/** Local to this browser and viewer, independent of feed ranking and filters. */
export function getCommonRoomHeaderVisible(viewerId: string): boolean {
  return read(`incommon:common-room-header:${viewerId}`) !== "hidden";
}

export function setCommonRoomHeaderVisible(viewerId: string, visible: boolean): void {
  write(`incommon:common-room-header:${viewerId}`, visible ? "visible" : "hidden");
}

export function getFeedTab(fallback = "for-you"): string {
  return read(KEYS.feedTab) ?? fallback;
}

export function setFeedTab(tab: string) {
  write(KEYS.feedTab, tab);
}

export function getScrollPosition(key: string): number {
  const value = Number(read(KEYS.scrollPrefix + key));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function setScrollPosition(key: string, position: number) {
  if (!Number.isFinite(position) || position < 0) return;
  write(KEYS.scrollPrefix + key, String(Math.round(position)));
}

// --- One-time redesign theme migration (light + blue default) ---

/** next-themes storage key (see routes/__root.tsx ThemeProvider). */
export const THEME_STORAGE_KEY = "vite-ui-theme";
/** Bump to re-run the one-time reset on the next redesign. */
export const THEME_REDESIGN_VERSION = "2026-12-light-blue-v1";
const THEME_REDESIGN_KEY = "incommon:theme-redesign-version";
const PERSONALIZATION_SUPPRESSION_KEY = "incommon:theme-redesign-personalization";

type StorageLike = Pick<Storage, "getItem" | "setItem"> &
  Partial<Pick<Storage, "removeItem" | "key" | "length">>;

function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Pure: the reset runs exactly once per redesign version. */
export function needsThemeRedesignMigration(storedVersion: string | null): boolean {
  return storedVersion !== THEME_REDESIGN_VERSION;
}

/**
 * First entry after the redesign: reset the stored next-themes choice
 * (dark/system) and accent to light + blue, whatever was saved before.
 * Runs before ThemeProvider mounts (components/theme-provider.tsx) so
 * there is no dark flash. Afterwards the user's own choice — including
 * dark or system picked explicitly in the toggle — is respected.
 * Returns true when the reset ran.
 */
export function migrateThemePreferences(storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    if (!needsThemeRedesignMigration(storage.getItem(THEME_REDESIGN_KEY))) return false;
    storage.setItem(THEME_STORAGE_KEY, "light");
    storage.setItem(KEYS.accent, "blue");
    // Synced personalization (beta5) can also repaint primary/background
    // and auto-switch to dark; arm one-time suppression for whatever
    // values are currently synced (see shouldApplyPersonalizationTheme).
    storage.setItem(PERSONALIZATION_SUPPRESSION_KEY, "pending");
    storage.setItem(THEME_REDESIGN_KEY, THEME_REDESIGN_VERSION);
    return true;
  } catch {
    return false;
  }
}

/**
 * Gate for synced personalization theme values after the redesign.
 * The first fingerprint seen after migration is recorded and NOT
 * applied (it predates the redesign, e.g. a legacy green primary); the same
 * fingerprint stays suppressed on later visits, while any changed
 * fingerprint means the user re-chose in Personalize and applies.
 * Radius/sidebar/shortcuts are unaffected — the caller only strips
 * primary/background/autoTheme when this returns false.
 */
export function shouldApplyPersonalizationTheme(
  fingerprint: string,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage) return true;
  try {
    const suppressed = storage.getItem(PERSONALIZATION_SUPPRESSION_KEY);
    if (suppressed === null) return true;
    if (suppressed === "pending") {
      storage.setItem(PERSONALIZATION_SUPPRESSION_KEY, fingerprint);
      return false;
    }
    if (suppressed === fingerprint) return false;
    storage.setItem(PERSONALIZATION_SUPPRESSION_KEY, "");
    return true;
  } catch {
    return true;
  }
}

// --- Apply everything to <html> ---

export function applyStoredPreferences() {
  const root = document.documentElement;
  applyWallpaper(isWallpaperEnabled() ? getWallpaper() : "off");
  root.dataset.density = getFeedDensity();
  root.dataset.contrast = getContrast();
  root.dataset.textSize = getTextSize();
  // This attribute is only the app override. CSS and smooth scrolling
  // check the OS live, so a system opt-out at startup cannot stick forever.
  root.dataset.reduceMotion = String(getReduceMotion(false));
  root.dataset.accent = getAccent();
  root.lang = getLanguage();
}

// --- Account scope: server-synced preferences must not leak across accounts ---

const ACCOUNT_SCOPE_KEY = "incommon:account-scope";
/** localStorage mirrors of account-bound state, cleared on account change. */
const ACCOUNT_BOUND_KEYS = [
  "incommon:quiet-prefs",
  "incommon:quiet-usage",
  KEYS.readPosts,
  KEYS.feedTab,
] as const;

export function getAccountScope(storage: StorageLike | null = defaultStorage()): string | null {
  try {
    return storage?.getItem(ACCOUNT_SCOPE_KEY) ?? null;
  } catch {
    return null;
  }
}

/**
 * Record which account the local mirrors belong to. Device-level
 * preferences (language, theme, accent preset, density, ...) are
 * deliberately kept; account-bound mirrors (quiet prefs/usage, read
 * posts, feed tab, scroll positions) are cleared when the signed-in
 * account changes so one account's settings never apply to another.
 * Returns "changed" only when a different account was recorded before.
 */
export function syncAccountScope(
  userId: string,
  storage: StorageLike | null = defaultStorage(),
): "first" | "unchanged" | "changed" {
  if (!storage || !userId) return "unchanged";
  try {
    const previous = storage.getItem(ACCOUNT_SCOPE_KEY);
    if (previous === userId) return "unchanged";
    storage.setItem(ACCOUNT_SCOPE_KEY, userId);
    if (!previous) return "first";
    for (const key of ACCOUNT_BOUND_KEYS) storage.removeItem?.(key);
    if (storage.key && typeof storage.length === "number") {
      const scrollKeys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key?.startsWith(KEYS.scrollPrefix)) scrollKeys.push(key);
      }
      for (const key of scrollKeys) storage.removeItem?.(key);
    }
    try {
      window.dispatchEvent(
        new CustomEvent(PREFERENCES_EVENT, { detail: { key: ACCOUNT_SCOPE_KEY } }),
      );
    } catch {
      // Non-browser environment; nothing to notify.
    }
    return "changed";
  } catch {
    return "unchanged";
  }
}

/** True while pre-redesign synced theme values are held back (see above). */
export function isPersonalizationThemeSuppressed(
  fingerprint: string,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  try {
    const suppressed = storage?.getItem(PERSONALIZATION_SUPPRESSION_KEY);
    return suppressed === "pending" || suppressed === fingerprint;
  } catch {
    return false;
  }
}

/**
 * The user explicitly saved in Personalize: whatever is shown there
 * is now the chosen value, so the redesign suppression ends and the
 * saved accent/auto-theme apply as displayed.
 */
export function markPersonalizationThemeApplied(
  storage: StorageLike | null = defaultStorage(),
) {
  try {
    storage?.setItem(PERSONALIZATION_SUPPRESSION_KEY, "");
  } catch {
    // Storage unavailable; suppression simply stays for this device.
  }
}
