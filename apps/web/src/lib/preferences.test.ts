import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { dictionaries, loadAllDictionaries, translate } from "./i18n";

beforeAll(async () => {
  await loadAllDictionaries();
});
import {
  accentPresetForHex,
  applyStoredPreferences,
  getAccent,
  getWallpaper,
  setWallpaper,
  setWallpaperEnabled,
  getContrast,
  getCommonRoomHeaderVisible,
  FULL_LANGUAGES,
  getFeedDensity,
  getFeedTab,
  getLanguage,
  getReadPostIds,
  getReduceMotion,
  getScrollPosition,
  getSoundNotifications,
  getTextSize,
  getTimeFormat,
  isPostRead,
  markPostRead,
  MAX_READ_POSTS,
  isPersonalizationThemeSuppressed,
  markPersonalizationThemeApplied,
  migrateThemePreferences,
  needsThemeRedesignMigration,
  shouldApplyPersonalizationTheme,
  THEME_REDESIGN_VERSION,
  THEME_STORAGE_KEY,
  parseAccent,
  parseBoolean,
  parseContrast,
  parseFeedDensity,
  parseLanguage,
  parseReadPostIds,
  parseTextSize,
  parseTimeFormat,
  playNotificationSound,
  PREFERENCES_EVENT,
  setAccent,
  setContrast,
  setCommonRoomHeaderVisible,
  setFeedDensity,
  setFeedTab,
  setLanguage,
  setReduceMotion,
  setScrollPosition,
  setSoundNotifications,
  setTextSize,
  setTimeFormat,
  syncAccountScope,
} from "./preferences";

beforeEach(() => {
  window.localStorage.clear();
  const root = document.documentElement;
  delete root.dataset.wallpaper;
  delete root.dataset.density;
  delete root.dataset.contrast;
  delete root.dataset.textSize;
  delete root.dataset.reduceMotion;
  delete root.dataset.accent;
  root.lang = "en";
});

describe("preference parsers", () => {
  it("fall back to defaults for missing or unknown values", () => {
    expect(parseFeedDensity(null)).toBe("comfortable");
    expect(parseFeedDensity("compact")).toBe("compact");
    expect(parseFeedDensity("wide")).toBe("comfortable");
    expect(parseContrast("high")).toBe("high");
    expect(parseContrast("ultra")).toBe("normal");
    expect(parseTextSize("s")).toBe("s");
    expect(parseTextSize("l")).toBe("l");
    expect(parseTextSize("xl")).toBe("m");
    expect(parseAccent("clay")).toBe("clay");
    expect(parseAccent("ink")).toBe("ink");
    expect(parseAccent("purple")).toBe("blue");
    expect(parseAccent("green")).toBe("blue");
    expect(parseAccent("blue")).toBe("blue");
    expect(parseLanguage("pl")).toBe("pl");
    expect(parseLanguage("en")).toBe("en");
    expect(parseTimeFormat("absolute")).toBe("absolute");
    expect(parseTimeFormat("weird")).toBe("relative");
    expect(parseBoolean("true", false)).toBe(true);
    expect(parseBoolean("false", true)).toBe(false);
    expect(parseBoolean(null, true)).toBe(true);
    expect(parseBoolean("yes", false)).toBe(false);
  });

  it("parses read post ids defensively", () => {
    expect(parseReadPostIds(null)).toEqual([]);
    expect(parseReadPostIds("not json")).toEqual([]);
    expect(parseReadPostIds('{"a":1}')).toEqual([]);
    expect(parseReadPostIds('["a", 2, "", "a", "b"]')).toEqual(["a", "b"]);
  });
});

describe("Common Room header preference", () => {
  it("defaults to shown, remembers each viewer separately, and does not change the feed tab", () => {
    setFeedTab("following");
    expect(getCommonRoomHeaderVisible("viewer-a")).toBe(true);
    setCommonRoomHeaderVisible("viewer-a", false);
    expect(getCommonRoomHeaderVisible("viewer-a")).toBe(false);
    expect(getCommonRoomHeaderVisible("viewer-b")).toBe(true);
    setCommonRoomHeaderVisible("viewer-a", true);
    expect(getCommonRoomHeaderVisible("viewer-a")).toBe(true);
    expect(getFeedTab()).toBe("following");
  });
});

describe("preference storage and application", () => {
  it("round-trips every preference and mirrors it onto <html>", () => {
    setFeedDensity("compact");
    setContrast("high");
    setTextSize("l");
    setReduceMotion(true);
    setAccent("clay");
    setLanguage("pl");
    setTimeFormat("absolute");
    setSoundNotifications(true);

    expect(getFeedDensity()).toBe("compact");
    expect(getContrast()).toBe("high");
    expect(getTextSize()).toBe("l");
    expect(getReduceMotion()).toBe(true);
    expect(getAccent()).toBe("clay");
    expect(getLanguage()).toBe("pl");
    expect(getTimeFormat()).toBe("absolute");
    expect(getSoundNotifications()).toBe(true);

    const root = document.documentElement;
    expect(root.dataset.density).toBe("compact");
    expect(root.dataset.contrast).toBe("high");
    expect(root.dataset.textSize).toBe("l");
    expect(root.dataset.reduceMotion).toBe("true");
    expect(root.dataset.accent).toBe("clay");
    expect(root.lang).toBe("pl");
  });

  it("uses safe defaults when nothing is stored", () => {
    expect(getFeedDensity()).toBe("comfortable");
    expect(getContrast()).toBe("normal");
    expect(getTextSize()).toBe("m");
    expect(getAccent()).toBe("blue");
    expect(getTimeFormat()).toBe("relative");
    expect(getSoundNotifications()).toBe(false);
  });

  it("starts with the wallpaper off and keeps a valid fallback", () => {
    expect(getWallpaper()).toBe("aurora");
    window.localStorage.setItem("incommon:wallpaper", "unknown");
    applyStoredPreferences();
    expect(document.documentElement.dataset.wallpaper).toBe("off");
    setWallpaperEnabled(true);
    expect(document.documentElement.dataset.wallpaper).toBe("aurora");
  });

  it("remembers a previous wallpaper while switched off across reloads", () => {
    window.localStorage.setItem("incommon:wallpaper", "dusk");
    applyStoredPreferences();
    expect(document.documentElement.dataset.wallpaper).toBe("off");
    setWallpaperEnabled(true);
    expect(document.documentElement.dataset.wallpaper).toBe("dusk");
    setWallpaperEnabled(false);
    applyStoredPreferences();
    expect(document.documentElement.dataset.wallpaper).toBe("off");
    expect(getWallpaper()).toBe("dusk");
  });

  it("replaces the former bridge wallpaper with Strafes", () => {
    window.localStorage.setItem("incommon:wallpaper", "bridge");
    expect(getWallpaper()).toBe("strafes");
  });

  it("restores local images and rejects external URLs in photo slots", () => {
    window.localStorage.setItem("incommon:wallpaper:photo1", "data:image/webp;base64,AAAA");
    setWallpaper("photo1");
    applyStoredPreferences();
    expect(document.documentElement.style.getPropertyValue("--wallpaper")).toContain("data:image/webp");
    window.localStorage.setItem("incommon:wallpaper:photo1", "https://example.org/track");
    applyStoredPreferences();
    expect(getWallpaper()).toBe("aurora");
    expect(document.documentElement.style.getPropertyValue("--wallpaper")).toBe("");
  });

  it("applies the wallpaper immediately and restores it from local storage", () => {
    setWallpaper("sunset");
    expect(document.documentElement.dataset.wallpaper).toBe("sunset");
    delete document.documentElement.dataset.wallpaper;
    applyStoredPreferences();
    expect(document.documentElement.dataset.wallpaper).toBe("sunset");
    expect(getWallpaper()).toBe("sunset");
  });

  it("applyStoredPreferences restores all data attributes", () => {
    window.localStorage.setItem("incommon:feed-density", "compact");
    window.localStorage.setItem("incommon:contrast", "high");
    window.localStorage.setItem("incommon:text-size", "s");
    window.localStorage.setItem("incommon:reduce-motion", "true");
    window.localStorage.setItem("incommon:accent", "ink");
    window.localStorage.setItem("incommon:language", "pl");

    applyStoredPreferences();

    const root = document.documentElement;
    expect(root.dataset.density).toBe("compact");
    expect(root.dataset.contrast).toBe("high");
    expect(root.dataset.textSize).toBe("s");
    expect(root.dataset.reduceMotion).toBe("true");
    expect(root.dataset.accent).toBe("ink");
    expect(root.lang).toBe("pl");
  });

  it("dispatches the preferences event on change", () => {
    const listener = vi.fn();
    window.addEventListener(PREFERENCES_EVENT, listener);
    setLanguage("pl");
    window.removeEventListener(PREFERENCES_EVENT, listener);
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0]![0] as CustomEvent).detail).toEqual({
      key: "incommon:language",
    });
  });
});

describe("redesign theme migration", () => {
  it("resets stored dark/system theme and accent to light + blue once", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    window.localStorage.setItem("incommon:accent", "ink");

    expect(needsThemeRedesignMigration(null)).toBe(true);
    expect(migrateThemePreferences()).toBe(true);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(getAccent()).toBe("blue");
    expect(window.localStorage.getItem("incommon:theme-redesign-version")).toBe(
      THEME_REDESIGN_VERSION,
    );

    // Later explicit user choices are respected: no second reset.
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    window.localStorage.setItem("incommon:accent", "clay");
    expect(needsThemeRedesignMigration(THEME_REDESIGN_VERSION)).toBe(false);
    expect(migrateThemePreferences()).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    expect(getAccent()).toBe("clay");
  });

  it("suppresses pre-redesign synced personalization until it changes", () => {
    expect(migrateThemePreferences()).toBe(true);
    const stale = JSON.stringify({ primary: "legacy-primary", autoTheme: true });
    expect(shouldApplyPersonalizationTheme(stale)).toBe(false);
    expect(shouldApplyPersonalizationTheme(stale)).toBe(false);
    const rechosen = JSON.stringify({ primary: "#149bf3", autoTheme: false });
    expect(shouldApplyPersonalizationTheme(rechosen)).toBe(true);
    expect(shouldApplyPersonalizationTheme(rechosen)).toBe(true);
  });

  it("applies personalization when no migration is pending", () => {
    expect(shouldApplyPersonalizationTheme("{}")).toBe(true);
  });
});

describe("read posts", () => {
  it("marks, dedupes and reports read posts", () => {
    expect(isPostRead("a")).toBe(false);
    markPostRead("a");
    markPostRead("b");
    markPostRead("a");
    expect(isPostRead("a")).toBe(true);
    expect(getReadPostIds()).toEqual(["b", "a"]);
  });

  it("keeps only the most recent ids up to the cap", () => {
    for (let index = 0; index < MAX_READ_POSTS + 25; index += 1) {
      markPostRead(`post-${index}`);
    }
    const ids = getReadPostIds();
    expect(ids).toHaveLength(MAX_READ_POSTS);
    expect(ids[0]).toBe("post-25");
    expect(ids[ids.length - 1]).toBe(`post-${MAX_READ_POSTS + 24}`);
    expect(isPostRead("post-0")).toBe(false);
  });
});

describe("feed tab and scroll memory", () => {
  it("round-trips the feed tab with a fallback", () => {
    expect(getFeedTab()).toBe("for-you");
    expect(getFeedTab("following")).toBe("following");
    setFeedTab("following");
    expect(getFeedTab()).toBe("following");
  });

  it("round-trips scroll positions per key and rejects junk", () => {
    expect(getScrollPosition("home")).toBe(0);
    setScrollPosition("home", 1234.6);
    setScrollPosition("explore", 40);
    expect(getScrollPosition("home")).toBe(1235);
    expect(getScrollPosition("explore")).toBe(40);
    setScrollPosition("home", -5);
    expect(getScrollPosition("home")).toBe(1235);
    window.localStorage.setItem("incommon:scroll:home", "junk");
    expect(getScrollPosition("home")).toBe(0);
  });
});

describe("notification sound", () => {
  it("stays silent while the toggle is off", () => {
    expect(playNotificationSound()).toBe(false);
  });

  it("does not throw when enabled without WebAudio", () => {
    setSoundNotifications(true);
    expect(() => playNotificationSound()).not.toThrow();
  });
});

describe("i18n labels", () => {
  it("covers the same keys in every full dictionary", () => {
    const englishKeys = Object.keys(dictionaries.en!).sort();
    for (const language of FULL_LANGUAGES) {
      const dictionary = dictionaries[language]!;
      expect(Object.keys(dictionary).sort()).toEqual(englishKeys);
      for (const value of Object.values(dictionary)) expect(value.length).toBeGreaterThan(0);
    }
  });

  it("translates navigation labels", () => {
    expect(translate("en", "nav.home")).toBe("Home");
    expect(translate("pl", "nav.home")).toBe("Strona główna");
    expect(translate("pl", "nav.bookmarks")).toBe("Zapisane");
    expect(translate("pl", "nav.peopleToFollow")).toBe("Kogo obserwować");
    expect(translate("en", "nav.shortcuts")).toBe("Keyboard shortcuts");
  });
});

describe("settings consistency (A13)", () => {
  it("account switch clears account-bound mirrors, keeps device language/theme", () => {
    window.localStorage.setItem("incommon:language", "pl");
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    expect(syncAccountScope("user-a")).toBe("first");
    window.localStorage.setItem("incommon:quiet-prefs", "{}");
    window.localStorage.setItem("incommon:read-posts", '["p1"]');
    window.localStorage.setItem("incommon:scroll:home", "120");
    expect(syncAccountScope("user-a")).toBe("unchanged");
    expect(window.localStorage.getItem("incommon:quiet-prefs")).toBe("{}");
    expect(syncAccountScope("user-b")).toBe("changed");
    expect(window.localStorage.getItem("incommon:quiet-prefs")).toBeNull();
    expect(window.localStorage.getItem("incommon:read-posts")).toBeNull();
    expect(window.localStorage.getItem("incommon:scroll:home")).toBeNull();
    // Device-level preferences are not the other account's to reset.
    expect(getLanguage()).toBe("pl");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
  });

  it("explicit Personalize save ends suppression for the shown values", () => {
    expect(migrateThemePreferences()).toBe(true);
    const fingerprint = JSON.stringify({ primary: "#14b8a6", autoTheme: true });
    expect(isPersonalizationThemeSuppressed(fingerprint)).toBe(true);
    expect(shouldApplyPersonalizationTheme(fingerprint)).toBe(false);
    expect(isPersonalizationThemeSuppressed(fingerprint)).toBe(true);
    markPersonalizationThemeApplied();
    expect(isPersonalizationThemeSuppressed(fingerprint)).toBe(false);
    expect(shouldApplyPersonalizationTheme(fingerprint)).toBe(true);
  });

  it("preset accent choice clears a custom inline accent", () => {
    const root = document.documentElement;
    root.style.setProperty("--primary", "#14b8a6");
    root.style.setProperty("--ring", "#14b8a6");
    setAccent("clay");
    expect(root.dataset.accent).toBe("clay");
    expect(root.style.getPropertyValue("--primary")).toBe("");
    expect(root.style.getPropertyValue("--ring")).toBe("");
    expect(getAccent()).toBe("clay");
  });

  it("maps synced hexes back to presets, custom stays custom", () => {
    expect(accentPresetForHex("#149BF3")).toBe("blue");
    expect(accentPresetForHex("#b34700")).toBe("clay");
    expect(accentPresetForHex("#14b8a6")).toBeNull();
    expect(accentPresetForHex(undefined)).toBeNull();
  });
});
