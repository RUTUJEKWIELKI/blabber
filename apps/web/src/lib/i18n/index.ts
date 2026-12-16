import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  getLanguage,
  PREFERENCES_EVENT,
  SUPPORTED_LANGUAGES,
  type LanguagePreference,
} from "../preferences";
import { en, type MessageKey } from "./en";
import { pl } from "./pl";

export type { MessageKey } from "./en";
export { SUPPORTED_LANGUAGES, LANGUAGE_NAMES, type LanguagePreference } from "../preferences";

/**
 * Loaded dictionaries. Polish and English ship in the main chunk (the
 * primary audience + the fallback); de/es/fr/uk are code-split and
 * loaded on demand via loadDictionary, so first paint does not pay for
 * ~470 kB of translations nobody selected. Until a lazy dictionary
 * arrives, translate() falls back to English for that language.
 */
export const dictionaries: Partial<Record<LanguagePreference, Record<MessageKey, string>>> = {
  pl,
  en,
};

const dictionaryLoaders: Partial<
  Record<LanguagePreference, () => Promise<Record<MessageKey, string>>>
> = {
  de: () => import("./de").then((m) => m.de),
  es: () => import("./es").then((m) => m.es),
  fr: () => import("./fr").then((m) => m.fr),
  uk: () => import("./uk").then((m) => m.uk),
};

const dictionaryLoads = new Map<LanguagePreference, Promise<void>>();

/** Load (once) the dictionary for `language`; no-op when already loaded. */
export function loadDictionary(language: LanguagePreference): Promise<void> {
  if (dictionaries[language]) return Promise.resolve();
  const loader = dictionaryLoaders[language];
  if (!loader) return Promise.resolve();
  let pending = dictionaryLoads.get(language);
  if (!pending) {
    pending = loader()
      .then((dictionary) => {
        dictionaries[language] = dictionary;
      })
      .catch(() => {
        // Offline / stale chunk: keep the English fallback and allow a
        // later retry instead of caching the failure forever.
        dictionaryLoads.delete(language);
      });
    dictionaryLoads.set(language, pending);
  }
  return pending;
}

/** Load every dictionary (tests, language pickers that preview strings). */
export async function loadAllDictionaries(): Promise<void> {
  await Promise.all(
    (Object.keys(dictionaryLoaders) as LanguagePreference[]).map(loadDictionary),
  );
}

export type TranslateParams = Record<string, string | number>;

/** Base keys that have plural forms, e.g. "count.posts" -> count.posts.one/... */
export type PluralKey = {
  [K in MessageKey]: K extends `${infer Base}.one` ? Base : never;
}[MessageKey];

export type TranslateKey = MessageKey | PluralKey;

function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/**
 * Translate `key` into `language`, interpolating `{name}` placeholders.
 * When `params.count` is a number and plural forms exist for the key
 * (`<key>.one/.few/.many/.other`), the form is chosen with
 * Intl.PluralRules for the language. The count itself is formatted with
 * Intl.NumberFormat. Unknown keys fall back to English, then to the key.
 */
export function translate(
  language: LanguagePreference,
  key: TranslateKey,
  params?: TranslateParams,
): string {
  const dict = dictionaries[language] ?? en;
  let template: string | undefined;
  const formatted: TranslateParams | undefined = params ? { ...params } : undefined;
  if (typeof params?.count === "number") {
    const category = new Intl.PluralRules(language).select(params.count);
    template =
      dict[`${key}.${category}` as MessageKey] ??
      dict[`${key}.other` as MessageKey] ??
      en[`${key}.${category}` as MessageKey] ??
      en[`${key}.other` as MessageKey];
    if (formatted) formatted.count = new Intl.NumberFormat(language).format(params.count);
  }
  template ??= dict[key as MessageKey] ?? en[key as MessageKey] ?? key;
  return interpolate(template, formatted);
}

/** Format a number for display in `language`. */
export function formatNumber(language: LanguagePreference, value: number): string {
  return new Intl.NumberFormat(language).format(value);
}

/**
 * Known server/auth/zod messages (English, as sent by the API) mapped to
 * dictionary keys. The client translates API errors at the point where
 * they are shown (toasts, form errors); anything unknown becomes a
 * generic localized message instead of leaking raw English. See
 * docs/i18n.md.
 */
const API_MESSAGE_KEYS: Record<string, MessageKey> = {
  "Authentication required": "error.authRequired",
  "That post does not exist": "error.postNotExist",
  "That profile does not exist": "error.profileNotExist",
  "The post you are replying to is gone": "error.replyTargetGone",
  "Replies can only be added to a top-level post": "error.replyTopLevel",
  "The post you are quoting is gone": "error.quoteTargetGone",
  "Scheduled time must be in the future": "error.scheduledFuture",
  "Only top-level posts can be pinned": "error.pinTopLevel",
  "This poll has ended": "error.pollEnded",
  "That poll option does not exist": "error.pollOptionNotExist",
  "That username is already taken": "error.usernameTaken",
  "You cannot follow yourself": "error.followSelf",
  "That notification does not exist": "error.notificationNotExist",
  "You cannot do that to yourself": "error.selfAction",
  "That follow request does not exist": "error.followRequestNotExist",
  "That collection already exists": "error.collectionExists",
  "That collection does not exist": "error.collectionNotExist",
  "This is private": "error.private",
  "Invalid email or password": "error.invalidCredentials",
  "Email or password is incorrect": "error.invalidCredentials",
  "User already exists": "error.emailRegistered",
  "User already exists. Use another email.": "error.emailRegistered",
  "Email is already registered": "error.emailRegistered",
  "Invalid email address": "validation.email",
  "Enter a valid date of birth": "validation.dobValid",
  "You must be at least 13 years old": "validation.age13",
  "Date of birth cannot be in the future": "validation.dobFuture",
  "Select your gender": "validation.gender",
  "Enter a full website URL, starting with https://": "validation.website",
  "Enter a valid website URL, starting with https://": "validation.website",
  "Provide a user id or username": "error.profileNotExist",
  "Image uploads are not configured": "upload.notConfigured",
  "Unsupported image type": "upload.unsupportedType",
  "Image is too large": "upload.tooLarge",
  "Too many uploads, try again later": "upload.tooMany",
  "Invalid image size": "upload.failed",
};

/**
 * Localize a message that may be a dictionary key (form validation uses
 * keys as zod messages), a known API/auth message, or anything else
 * (generic localized fallback).
 */
export function localizeMessage(
  language: LanguagePreference,
  message: string | null | undefined,
  fallbackKey: MessageKey = "error.generic",
): string {
  if (!message) return translate(language, fallbackKey);
  if (message in en) return translate(language, message as MessageKey);
  const mapped = API_MESSAGE_KEYS[message];
  if (mapped) return translate(language, mapped);
  if (/^You can only \w+ your own posts$/.test(message)) {
    return translate(language, "error.ownPostsOnly");
  }
  const maxChars = /^(?:Use at most (\d+) characters|validation\.maxChars:(\d+))$/.exec(message);
  if (maxChars) return translate(language, "validation.maxChars", { count: Number(maxChars[1] ?? maxChars[2]) });
  return translate(language, fallbackKey);
}

/** Localize an unknown thrown/API error for display. */
export function localizeError(
  language: LanguagePreference,
  error: unknown,
  fallbackKey: MessageKey = "error.generic",
): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message)
        : typeof error === "string"
          ? error
          : null;
  return localizeMessage(language, message, fallbackKey);
}

export interface I18n {
  language: LanguagePreference;
  /** BCP-47 locale for Intl formatting (same as the language code). */
  locale: LanguagePreference;
  t: (key: TranslateKey, params?: TranslateParams) => string;
  tMessage: (message: string | null | undefined, fallbackKey?: MessageKey) => string;
  tError: (error: unknown, fallbackKey?: MessageKey) => string;
  formatNumber: (value: number) => string;
}

const I18nContext = createContext<LanguagePreference | null>(null);

/**
 * Current UI language from preferences. Re-renders when the preference
 * changes in this tab (`incommon:preferences`) or another tab (`storage`).
 */
export function useLanguage(): LanguagePreference {
  const fromContext = useContext(I18nContext);
  const [language, setLanguageState] = useState<LanguagePreference>(() => getLanguage());
  const [, setDictionaryVersion] = useState(0);
  const effective = fromContext ?? language;

  useEffect(() => {
    if (dictionaries[effective]) return;
    let cancelled = false;
    void loadDictionary(effective).then(() => {
      if (!cancelled) setDictionaryVersion((version) => version + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [effective]);

  useEffect(() => {
    const sync = () => setLanguageState(getLanguage());
    sync();
    window.addEventListener(PREFERENCES_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PREFERENCES_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return effective;
}

export function useI18n(): I18n {
  const language = useLanguage();
  const t = useCallback(
    (key: TranslateKey, params?: TranslateParams) => translate(language, key, params),
    [language],
  );
  const tMessage = useCallback(
    (message: string | null | undefined, fallbackKey?: MessageKey) =>
      localizeMessage(language, message, fallbackKey),
    [language],
  );
  const tError = useCallback(
    (error: unknown, fallbackKey?: MessageKey) => localizeError(language, error, fallbackKey),
    [language],
  );
  const format = useCallback((value: number) => formatNumber(language, value), [language]);
  return useMemo(
    () => ({ language, locale: language, t, tMessage, tError, formatNumber: format }),
    [language, t, tMessage, tError, format],
  );
}

/** Route pathname -> document title key, for runtime title updates. */
const TITLE_KEYS: Array<[RegExp, MessageKey]> = [
  [/^\/$/, "meta.title"],
  [/^\/home\/?$/, "title.home"],
  [/^\/search\/?$/, "title.search"],
  [/^\/explore\/?$/, "title.explore"],
  [/^\/notifications\/?$/, "title.notifications"],
  [/^\/bookmarks\/?$/, "title.bookmarks"],
  [/^\/drafts\/?$/, "title.drafts"],
  [/^\/profile\/?$/, "title.profile"],
  [/^\/settings\/?$/, "title.settings"],
  [/^\/developers\/?$/, "title.developers"],
  [/^\/status\/?$/, "title.status"],
  [/^\/login\/?$/, "title.signIn"],
  [/^\/register\/?$/, "title.createAccount"],
  [/^\/posts\//, "title.post"],
  [/^\/users\//, "title.profile"],
  [/^\/tags\//, "title.hashtag"],
  [/^\/common-ground\/?$/, "title.commonGround"],
  [/^\/events\/?$/, "title.events"],
  [/^\/feeds\/?$/, "title.feeds"],
  [/^\/boards\/?$/, "title.boards"],
  [/^\/studio\/?$/, "title.studio"],
  [/^\/spaces\/?$/, "title.spaces"],
  [/^\/local\/?$/, "title.local"],
];

export function titleKeyForPath(pathname: string): MessageKey {
  return TITLE_KEYS.find(([pattern]) => pattern.test(pathname))?.[1] ?? "meta.title";
}

function setMeta(selector: string, content: string) {
  document.querySelector(selector)?.setAttribute("content", content);
}

/**
 * Applies the current language to the document: `<html lang>`, the meta
 * description / Open Graph / Twitter tags, and the document title for
 * the current route. Runs on mount and on every language change, so
 * switching language in Settings updates everything without a reload.
 */
export function applyLanguageToDocument(language: LanguagePreference) {
  document.documentElement.lang = language;
  const description = translate(language, "meta.description");
  const title = translate(language, titleKeyForPath(window.location.pathname));
  document.title = title;
  setMeta('meta[name="description"]', description);
  setMeta('meta[property="og:description"]', description);
  setMeta('meta[name="twitter:description"]', description);
  setMeta('meta[property="og:title"]', title);
  setMeta('meta[name="twitter:title"]', title);
}

/**
 * Provider mounted in the root route. Components also work without it
 * (useLanguage reads preferences directly), which keeps isolated
 * component tests simple; the provider centralizes document updates.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguagePreference>(() => getLanguage());

  useEffect(() => {
    const sync = () => setLanguageState(getLanguage());
    sync();
    window.addEventListener(PREFERENCES_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PREFERENCES_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    applyLanguageToDocument(language);
  }, [language]);

  return createElement(I18nContext.Provider, { value: language }, children);
}
