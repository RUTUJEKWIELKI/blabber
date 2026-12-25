import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

import { negotiateLanguage, translateServer } from "../../../../server/src/i18n";
import { formatDate, formatRelativeTime } from "../format";
import {
  detectLanguage, ENTRY_LANGUAGES, FULL_LANGUAGES, LANGUAGE_NAMES, parseLanguage, SUPPORTED_LANGUAGES,
} from "../preferences";
import { en, type MessageKey } from "./en";
import { dictionaries, loadAllDictionaries, localizeMessage, translate } from "./index";

// Load all code-split dictionaries before checking their contents.
beforeAll(async () => {
  await loadAllDictionaries();
});

function paramsOf(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "").sort();
}

describe("dictionary completeness", () => {
  it("has the same non-empty keys with the same {params} in all six languages", () => {
    const englishKeys = Object.keys(dictionaries.en!).sort();
    expect(englishKeys.length).toBeGreaterThan(600);
    for (const language of FULL_LANGUAGES) {
      const dictionary = dictionaries[language]!;
      expect(Object.keys(dictionary).sort()).toEqual(englishKeys);
      for (const key of englishKeys) {
        const value = dictionary[key as MessageKey]!;
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
        expect(paramsOf(value), `${language}:${key}`).toEqual(
          paramsOf(en[key as MessageKey]),
        );
      }
    }
  });

  it("ships Common Room, inbox and loader copy in every supported locale", () => {
    const keys = ["room.title", "room.intro", "room.shelf", "room.shortcuts", "room.noUnread", "room.miniChatPhone",
      "common.checkingSession", "chat.unread", "chat.subtitle"] as const;
    for (const language of SUPPORTED_LANGUAGES) {
      for (const key of keys) {
        expect(dictionaries[language]?.[key]?.trim(), language + ":" + key).toBeTruthy();
      }
    }
  });

  it("ships every chat composer action in all supported languages", () => {
    const keys = ["composer.options", "format.toolbar", "chat.stickers", "chat.poll", "chat.schedule", "chat.disappearing", "chat.recordVoice", "chat.scheduledFor", "chat.scheduleAt", "chat.disappearingOff", "chat.disappearHour", "chat.disappearDay", "chat.disappearWeek", "chat.pollQuestion", "chat.pollOption", "chat.addOption", "chat.createPoll", "chat.pollNeedsOptions", "chat.cancelRecording", "chat.stopRecording", "chat.recording", "chat.micDenied", "chat.uploading", "chat.uploadFailed", "chat.uploadTooLarge", "chat.scheduledToast", "chat.channelReadOnly", "chat.previewFile", "common.clear", "composer.draftNotSaved", "error.scheduledFuture", "etap1.gif"] as const;
    for (const language of SUPPORTED_LANGUAGES) for (const key of keys)
      expect(dictionaries[language]?.[key]?.trim(), language + ":" + key).toBeTruthy();
  });

  it("lists every supported language once, with a native name and a loaded dictionary", () => {
    expect(new Set(SUPPORTED_LANGUAGES).size).toBe(SUPPORTED_LANGUAGES.length);
    for (const language of SUPPORTED_LANGUAGES) {
      expect(LANGUAGE_NAMES[language].trim()).toBeTruthy();
      expect(dictionaries[language]).toBeDefined();
      expect(parseLanguage(language, ["en"])).toBe(language);
    }
  });

  it.each(ENTRY_LANGUAGES)("covers public entry points and preserves placeholders in %s", (code) => {
    const dictionary = dictionaries[code]!;
    expect(Object.keys(dictionary).sort()).toEqual(Object.keys(dictionaries.it!).sort());
    for (const [key, value] of Object.entries(dictionary)) {
      expect(value.trim().length, key).toBeGreaterThan(0);
      expect(paramsOf(value), key).toEqual(paramsOf(en[key as MessageKey]));
    }
    for (const key of Object.keys(en) as MessageKey[]) {
      if (/^(landing|auth|validation|kind|meta|nav|title)\./.test(key)) expect(dictionary[key], key).toBeTruthy();
    }
    for (const key of [
      "landing.heroTitle1", "landing.story.title", "auth.signInButton", "auth.signUpButton",
      "settings.language", "validation.email", "error.invalidCredentials", "beta7.waitlistNote",
      "account.twoFactorVerifyBody", "account.oauthApple", "beta1.passkeySignIn",
    ] as const) {
      expect(translate(code, key), key).not.toEqual(en[key]);
    }
    expect(localizeMessage(code, "Invalid email or password")).toBe(dictionary["error.invalidCredentials"]);
    expect(localizeMessage(code, "User already exists")).toBe(dictionary["error.emailRegistered"]);
    expect(localizeMessage(code, "validation.maxChars:160")).toContain("160");
    expect(translate(code, "nav.bookmarks")).not.toBe(en["nav.bookmarks"]);
    expect(translate(code, "search.placeholderShort")).not.toBe(en["search.placeholderShort"]);
    expect(translate(code, "title.messages")).toContain(translate(code, "nav.messages"));
    expect(translate(code, "title.settings")).toBe(`${translate(code, "nav.settings")} | incommon`);
    expect(translate(code, "beta5.titlePersonalize")).toContain(translate(code, "beta5.navPersonalize"));
    // Signed-in surfaces are only partially covered; unsupported copy still falls back.
    expect(translate(code, "chat.stopSharing")).toBe(en["chat.stopSharing"]);
    expect(translate(code, "count.posts", { count: 1 })).toBe("1 post");
    expect(translate(code, "count.posts", { count: 0 })).toBe("0 posts");
  });

  it.each(ENTRY_LANGUAGES)("localizes inbox and Home actions without translating message content in %s", (code) => {
    for (const key of [
      "chat.searchPlaceholder", "chat.folderRequests", "chat.catalog", "chat.selectConversation",
      "chat.messagePlaceholder", "chat.send", "chat.emptyThread", "chat.jumpToLatest",
      "home.filterPosts", "home.refresh", "home.beFirst", "home.followingHint", "feed.loadMore",
    ] as const) {
      // A valid translation may equal English (e.g. Norwegian "Send").
      expect(dictionaries[code]?.[key]?.trim(), code + ":" + key).toBeTruthy();
    }
    const original = "¡Mañana! 猫 🐈";
    expect(translate(code, "chat.youPrefix", { text: original })).toContain(original);
    expect(translate(code, "chat.replyingTo", { name: "Rin" })).toContain("Rin");
    expect(translate(code, "chat.typing", { name: "Rin" })).toContain("Rin");
  });

  it.each(ENTRY_LANGUAGES)("localizes the complete composer audience menu in %s", (code) => {
    const choices = [
      "social.visibilityPublic", "social.visibilityFriends", "social.visibilityCloseFriends",
      "social.visibilityList", "social.visibilityOnlyMe",
    ] as const;
    for (const key of [
      ...choices, "common.privateAccount", "social.visibility", "social.visibilityPickList",
      "social.composerMode", "social.preview",
    ] as const) {
      expect(dictionaries[code]?.[key]?.trim(), code + ":" + key).toBeTruthy();
    }
    const labels = choices.map((key) => translate(code, key));
    expect(new Set(labels).size).toBe(choices.length);
  });

  it.each(ENTRY_LANGUAGES)("localizes the Explore, Search and Notifications headings in %s", (code) => {
    expect(translate(code, "explore.title")).toBe(translate(code, "nav.explore"));
    expect(translate(code, "search.title")).toBe(translate(code, "nav.search"));
    expect(translate(code, "notifications.title")).toBe(translate(code, "nav.notifications"));
    for (const key of [
      "explore.subtitle", "explore.postsLabel", "explore.topWeek", "search.subtitle",
      "notifications.subtitle", "notifications.filterLabel", "beta5.notifCenter",
    ] as const) {
      expect(dictionaries[code]?.[key]?.trim(), code + ":" + key).toBeTruthy();
    }
  });

  it("defines one/few/many/other for every plural base", () => {
    const bases = Object.keys(dictionaries.en!)
      .filter((key) => key.endsWith(".one"))
      .map((key) => key.slice(0, -".one".length));
    expect(bases.length).toBeGreaterThan(5);
    for (const base of bases) {
      for (const form of ["one", "few", "many", "other"]) {
        expect(dictionaries.en!).toHaveProperty(`${base}.${form}`);
      }
    }
  });
});

describe("translate", () => {
  it("interpolates named params and formats numbers per locale", () => {
    expect(translate("en", "count.posts", { count: 1 })).toBe("1 post");
    expect(translate("pl", "common.viewProfile", { name: "Ola" })).toContain("Ola");
    expect(translate("de", "count.posts", { count: 1000 })).toContain("1.000");
  });

  it("pluralizes Polish and Ukrainian with few/many forms", () => {
    expect(translate("pl", "count.posts", { count: 1 })).toBe("1 wpis");
    expect(translate("pl", "count.posts", { count: 3 })).toBe("3 wpisy");
    expect(translate("pl", "count.posts", { count: 5 })).toBe("5 wpisów");
    expect(translate("pl", "count.posts", { count: 22 })).toBe("22 wpisy");
    expect(translate("uk", "count.posts", { count: 1 })).toBe("1 допис");
    expect(translate("uk", "count.posts", { count: 3 })).toBe("3 дописи");
    expect(translate("uk", "count.posts", { count: 5 })).toBe("5 дописів");
    expect(translate("en", "count.followers", { count: 2 })).toBe("2 followers");
  });

  it("localizes known API messages and never leaks unknown ones", () => {
    expect(localizeMessage("pl", "That post does not exist")).toBe(
      translate("pl", "error.postNotExist"),
    );
    expect(localizeMessage("de", "validation.maxChars:160")).toContain("160");
    expect(localizeMessage("fr", "Some raw server failure")).toBe(
      translate("fr", "error.generic"),
    );
  });
});

describe("language detection", () => {
  it("matches BCP-47 prefixes in order and falls back to English", () => {
    expect(detectLanguage(["de-AT", "pl"])).toBe("de");
    expect(detectLanguage(["fi-FI", "uk-UA"])).toBe("fi");
    expect(detectLanguage(["xx-XX", "uk-UA"])).toBe("uk");
    expect(detectLanguage(["xx-XX"])).toBe("en");
    expect(detectLanguage(["no-NO"])).toBe("nb");
    expect(detectLanguage(["pt-BR", "uk-UA"])).toBe("pt-BR");
    expect(detectLanguage(["pt-br"])).toBe("pt-BR");
    expect(detectLanguage(["pt-PT"])).toBe("pt-BR");
    expect(detectLanguage(["JA-jp", "it"])).toBe("ja");
    expect(detectLanguage(undefined)).toBe("en");
  });

  it("keeps every native code when matching browser preferences", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      expect(detectLanguage([language.toUpperCase(), "en"])).toBe(language);
    }
  });

  it("honors Chinese script preferences before region and keeps the selected script", () => {
    for (const region of ["TW", "HK", "MO"]) {
      expect(detectLanguage([`zh-${region}`])).toBe("zh-Hant");
      expect(detectLanguage([`zh-Hans-${region}`])).toBe("zh-Hans");
    }
    expect(detectLanguage(["zh"])).toBe("zh-Hans");
    expect(detectLanguage(["zh-CN"])).toBe("zh-Hans");
    expect(detectLanguage(["zh-SG"])).toBe("zh-Hans");
    expect(detectLanguage(["zh-Hant-CN"])).toBe("zh-Hant");
    expect(parseLanguage("zh-Hant", ["zh-CN"])).toBe("zh-Hant");
    expect(translate("zh-Hant", "auth.signInButton")).toBe("登入");
    expect(translate("zh-Hans", "auth.signInButton")).toBe("登录");
  });

  it("stored preference wins over browser languages", () => {
    expect(parseLanguage("fr", ["de-DE"])).toBe("fr");
    expect(parseLanguage(null, ["es-ES", "pl"])).toBe("es");
    expect(parseLanguage("xx", ["pl-PL"])).toBe("pl");
  });
});

describe("locale formatting", () => {
  it("formats dates and relative time per locale", () => {
    const date = new Date(1990, 4, 17);
    expect(formatDate(date, "en")).toContain("1990");
    expect(formatDate(date, "pl")).not.toBe(formatDate(date, "en"));
    const now = new Date().toISOString();
    expect(formatRelativeTime(now, "en")).toBe(translate("en", "common.justNow"));
    expect(formatRelativeTime(now, "pl")).toBe(translate("pl", "common.justNow"));
  });
});

describe("server language negotiation", () => {
  it("prefers ?lang= over Accept-Language", () => {
    expect(negotiateLanguage({ queryLang: "uk", acceptLanguage: "de" })).toBe("uk");
    expect(negotiateLanguage({ queryLang: "xx", acceptLanguage: "de" })).toBe("de");
  });

  it("respects q-values, prefixes and q=0", () => {
    expect(negotiateLanguage({ acceptLanguage: "fr;q=0.5, de-AT;q=0.9" })).toBe("de");
    expect(negotiateLanguage({ acceptLanguage: "pl;q=0, es" })).toBe("es");
    expect(negotiateLanguage({ acceptLanguage: "*" })).toBe("en");
    expect(negotiateLanguage({})).toBe("en");
  });

  it("pluralizes server counts", () => {
    expect(translateServer("pl", "posts", { count: 3 })).toBe("3 wpisy");
    expect(translateServer("uk", "followers", { count: 5 })).toBe("5 підписників");
  });
});


/**
 * Regression tests for scripts/check-i18n.mjs: the audit must FAIL on a
 * missing translation, on a used-but-undefined key (the raw
 * `home.followingHint` key that once reached the UI), on hardcoded copy
 * and on raw enum fields — not just pass on the clean tree.
 */
describe("check-i18n audit script", () => {
  const script = join(
    dirname(fileURLToPath(import.meta.url)),
    "../../../../../scripts/check-i18n.mjs",
  );
  const languages = ["pl", "en", "de", "es", "fr", "uk"];
  // Keys the audit always expects (dynamic-key expansions) + fixture copy.
  const baseKeys = [
    "meta.title",
    "meta.description",
    "home.title",
    "wallpaper.aurora",
    "wallpaper.lagoon",
    "wallpaper.sunset",
    "wallpaper.dusk",
    "wallpaper.strafes",
    "wallpaper.plain",
    "social.visibilityBadge.friends",
    "social.visibilityBadge.closeFriends",
    "social.visibilityBadge.list",
    "social.visibilityBadge.onlyMe",
    "social.mode.post",
    "social.mode.thread",
    "social.mode.article",
    "social.storyElement.text",
    "social.storyElement.sticker",
    "social.storyElement.drawing",
    "social.storyElement.poll",
    "social.storyElement.quiz",
    "social.storyElement.question",
    "social.storyElement.countdown",
  ];

  function fixture(mutate: (files: Map<string, string>) => void): string {
    const dict = (keys: string[]) =>
      `export const x = {\n${keys.map((k) => `  "${k}": "Text ${k}",`).join("\n")}\n} as const;\n`;
    const files = new Map<string, string>();
    for (const language of languages) {
      files.set(`apps/web/src/lib/i18n/${language}.ts`, dict(baseKeys));
    }
    const serverDict = (indent: string) =>
      `${indent}"tagline": "Tagline",\n${indent}"openIn": "Open",\n`;
    files.set(
      "apps/server/src/i18n.ts",
      `const en = {\n${serverDict("  ")}} as const;\n` +
        `const dictionaries = {\n${languages
          .filter((l) => l !== "en")
          .map((l) => `  ${l}: {\n${serverDict("    ")}  },`)
          .join("\n")}\n};\n`,
    );
    files.set(
      "apps/web/src/app.tsx",
      `export const App = () => <h1>{t("home.title")}</h1>;\n`,
    );
    const offlineMessages = Object.fromEntries(
      languages.map((l) => [
        l,
        { "offline.heading": "Offline heading", "common.tryAgain": "Try again" },
      ]),
    );
    files.set(
      "apps/web/public/offline.html",
      `<h1 id="offline-heading">Offline heading</h1>` +
        `<button id="offline-retry" type="button">Try again</button>\n`,
    );
    files.set(
      "apps/web/public/offline.js",
      `var MESSAGES = ${JSON.stringify(offlineMessages)};\n`,
    );
    files.set(
      "apps/web/index.html",
      `<title>Text meta.title</title>` +
        `<meta name="description" content="Text meta.description" />\n`,
    );
    files.set(
      "apps/web/public/manifest.webmanifest",
      JSON.stringify({ description: "Text meta.description" }),
    );
    mutate(files);
    const dir = mkdtempSync(join(tmpdir(), "check-i18n-"));
    for (const [rel, content] of files) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), content);
    }
    return dir;
  }

  function runAudit(mutate: (files: Map<string, string>) => void) {
    const dir = fixture(mutate);
    try {
      const result = spawnSync("node", [script, "--root", dir], { encoding: "utf8" });
      return { status: result.status, output: `${result.stdout}${result.stderr}` };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("passes on a clean fixture", () => {
    const { status, output } = runAudit(() => {});
    expect(output).toContain("clean");
    expect(status).toBe(0);
  });

  it("rejects a public translation missing from every entry dictionary", () => {
    const { status, output } = runAudit((files) => {
      files.set("apps/web/src/lib/preferences.ts", 'export const ENTRY_LANGUAGES = ["it"] as const;');
      files.set("apps/web/src/lib/i18n/public/it.ts", 'export default { "meta.title": "Titolo" };');
      files.set("apps/web/src/routes/login.tsx", 'export const SignIn = () => <h1>{t("home.title")}</h1>;');
    });
    expect(status).toBe(1);
    expect(output).toContain('it is missing key "home.title"');
  });

  it("fails when a key is missing in one language", () => {
    const { status, output } = runAudit((files) => {
      files.set(
        "apps/web/src/lib/i18n/pl.ts",
        files.get("apps/web/src/lib/i18n/pl.ts")!.replace(/.*"home\.title".*\n/, ""),
      );
    });
    expect(status).toBe(1);
    expect(output).toContain('pl is missing key "home.title"');
  });

  it("fails when code uses a key that does not exist (raw key in UI)", () => {
    const { status, output } = runAudit((files) => {
      files.set(
        "apps/web/src/app.tsx",
        `export const App = () => <p>{t("home.followingHint")}</p>;\n`,
      );
    });
    expect(status).toBe(1);
    expect(output).toContain('missing key "home.followingHint"');
  });

  it("fails on hardcoded JSX text, placeholder and option label", () => {
    const { status, output } = runAudit((files) => {
      files.set(
        "apps/web/src/app.tsx",
        `export const App = () => (<div><button>Save</button>` +
          `<input placeholder="Search people" />` +
          `<select><option value="x">Everyone</option></select></div>);\n`,
      );
    });
    expect(status).toBe(1);
    expect(output).toContain('hardcoded JSX text "Save"');
    expect(output).toContain('hardcoded attribute "Search people"');
    expect(output).toContain('hardcoded JSX text "Everyone"');
  });

  it("fails on a raw enum field and an unregistered dynamic key", () => {
    const { status, output } = runAudit((files) => {
      files.set(
        "apps/web/src/app.tsx",
        "export const App = ({ item }: any) => (\n" +
          "  <p>{item.type} {t(`home.tab.${item.id}` as never)}</p>\n);\n",
      );
    });
    expect(status).toBe(1);
    expect(output).toContain("raw enum field {item.type}");
    expect(output).toContain('dynamic key prefix "home.tab."');
  });

  it("finds non-Latin, interpolated and multiline JSX, raw errors and single-quoted keys", () => {
    const { status, output } = runAudit((files) => {
      files.set("apps/web/src/app.tsx", [
        "toast.error(error.message);",
        "export const Card = ({ post }: any) => (",
        "  <article aria-description={post.visible ? 'відкрити' : t('home.title')}>",
        "    Maintenance · {post.title}",
        "    <button aria-valuetext={`Step ${post.id}`}>保存</button>",
        "    {t(\n      'home.missing'\n    )}",
        "    {translate(getLanguage(), 'home.alsoMissing')}",
        "  </article>",
        ");",
      ].join("\n"));
    });
    expect(status).toBe(1);
    expect(output).toContain('hardcoded JSX text "Maintenance ·"');
    expect(output).toContain('hardcoded JSX text "保存"');
    expect(output).toContain('hardcoded attribute "відкрити"');
    expect(output).toContain('hardcoded attribute "Step"');
    expect(output).toContain("raw error message in toast/dialog");
    expect(output).toContain('missing key "home.missing"');
    expect(output).toContain('missing key "home.alsoMissing"');
  });

  it("does not mistake protocol values, control flow, names or user messages for UI copy", () => {
    const { status, output } = runAudit((files) => {
      files.set("apps/web/src/app.tsx", [
        "toast.error(tError(error));",
        "export const Card = ({ item }: any) => (",
        "  <article id='profile' data-state='pending' className='text-sm'>",
        "    <option value='Hate speech'>{t('home.title')}</option>",
        "    <a href='https://example.com' title={item.title}>incommon</a>",
        "    {item.kind === 'server' && item.message}",
        "  </article>",
        ");",
      ].join("\n"));
    });
    expect(output).toContain("clean");
    expect(status).toBe(0);
  });

  it("fails when the server uses a missing dictionary key", () => {
    const { status, output } = runAudit((files) => {
      files.set(
        "apps/server/src/embed.ts",
        `export const x = (language: never) => translateServer(language, "noSuchKey");\n`,
      );
    });
    expect(status).toBe(1);
    expect(output).toContain('missing server key "noSuchKey"');
  });
});
