import { beforeAll, describe, expect, it } from "vitest";

import { negotiateLanguage, translateServer } from "../../../../server/src/i18n";
import { formatDate, formatRelativeTime } from "../format";
import { detectLanguage, parseLanguage, SUPPORTED_LANGUAGES } from "../preferences";
import { dictionaries, loadAllDictionaries, localizeMessage, translate } from "./index";

// de/es/fr/uk dictionaries are code-split; load them before asserting.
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
    for (const language of SUPPORTED_LANGUAGES) {
      const dictionary = dictionaries[language]!;
      expect(Object.keys(dictionary).sort()).toEqual(englishKeys);
      for (const key of englishKeys) {
        const value = dictionary[key as keyof typeof dictionary];
        expect(value.trim().length, `${language}:${key}`).toBeGreaterThan(0);
        expect(paramsOf(value), `${language}:${key}`).toEqual(
          paramsOf(dictionaries.en![key as keyof NonNullable<typeof dictionaries.en>]),
        );
      }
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
    expect(detectLanguage(["pt-BR", "uk-UA"])).toBe("uk");
    expect(detectLanguage(["pt-BR"])).toBe("en");
    expect(detectLanguage(undefined)).toBe("en");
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
