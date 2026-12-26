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
  type LanguagePreference,
} from "../preferences";
import { staticTitleKeyForPath, titleKeyForPath as routeTitleKey } from "../route-transition";
import { en, type MessageKey } from "./en";
import { pl } from "./pl";
import { privateSendingBlocked } from "./private-sending-blocked";

export type { MessageKey } from "./en";
export { SUPPORTED_LANGUAGES, LANGUAGE_NAMES, type LanguagePreference } from "../preferences";

// The two primary dictionaries ship with the app. Each other locale is
// fetched on demand. Entry dictionaries contain only their translated
// keys; English is looked up at render time, not copied into every locale.
type Dictionary = Partial<Record<MessageKey, string>>;
export const dictionaries: Partial<Record<LanguagePreference, Dictionary>> = { pl, en };

type LazyLanguage = Exclude<LanguagePreference, "en" | "pl">;
const dictionaryLoaders: Record<LazyLanguage, () => Promise<Dictionary>> = {
  de: () => import("./de").then((m) => m.de),
  es: () => import("./es").then((m) => m.es),
  fr: () => import("./fr").then((m) => m.fr),
  uk: () => import("./uk").then((m) => m.uk),
  it: () => import("./public/it").then((m) => m.default),
  "pt-BR": () => import("./public/pt-BR").then((m) => m.default),
  nl: () => import("./public/nl").then((m) => m.default),
  cs: () => import("./public/cs").then((m) => m.default),
  sv: () => import("./public/sv").then((m) => m.default),
  tr: () => import("./public/tr").then((m) => m.default),
  ja: () => import("./public/ja").then((m) => m.default),
  ko: () => import("./public/ko").then((m) => m.default),
  id: () => import("./public/id").then((m) => m.default),
  vi: () => import("./public/vi").then((m) => m.default),
  th: () => import("./public/th").then((m) => m.default),
  hi: () => import("./public/hi").then((m) => m.default),
  ro: () => import("./public/ro").then((m) => m.default),
  el: () => import("./public/el").then((m) => m.default),
  hu: () => import("./public/hu").then((m) => m.default),
  da: () => import("./public/da").then((m) => m.default),
  fi: () => import("./public/fi").then((m) => m.default),
  nb: () => import("./public/nb").then((m) => m.default),
  "zh-Hans": () => import("./public/zh-Hans").then((m) => m.default),
  "zh-Hant": () => import("./public/zh-Hant").then((m) => m.default),
};

const dictionaryLoads = new Map<LanguagePreference, Promise<void>>();

/** Load (once) the dictionary for `language`; no-op when already loaded. */
export function loadDictionary(language: LanguagePreference): Promise<void> {
  if (language === "en" || language === "pl" || dictionaries[language]) return Promise.resolve();
  const loader = dictionaryLoaders[language];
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
  const dict = dictionaries[language];
  let template: string | undefined;
  const formatted: TranslateParams | undefined = params ? { ...params } : undefined;
  if (typeof params?.count === "number") {
    // A fallback such as "1 post" follows English grammar even for
    // languages without a singular form. Keep local number formatting.
    const other = `${key}.other` as MessageKey;
    const localized = dict?.[other] !== undefined;
    const category = new Intl.PluralRules(localized ? language : "en").select(params.count);
    const forms = localized ? dict : en;
    template = forms[`${key}.${category}` as MessageKey] ?? forms[other];
    if (formatted) formatted.count = new Intl.NumberFormat(language).format(params.count);
  }
  template ??= dict?.[key as MessageKey] ?? en[key as MessageKey] ?? key;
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
  "Step-up authentication required": "error.stepUpRequired",
  "Two-factor authentication required for staff actions": "stepUp.staffTwoFactorBody",
  "That confirmation did not match": "stepUp.invalid",
  "Admin access required": "admin.accessRequired",
  "That user does not exist": "admin.userMissing",
  "Only an admin can do that to an admin": "admin.adminOnly",
  "That space does not exist": "admin.spaceMissing",
  "That community does not exist": "admin.communityMissing",
  "That report does not exist": "admin.reportMissing",
  "You already have 3 open appeals": "admin.appealLimit",
  "That appeal does not exist": "admin.appealMissing",
  "That badge slug already exists": "admin.badgeConflict",
  "That badge does not exist": "admin.badgeMissing",
  "Invalid date": "admin.invalidDate",
  "A question is already scheduled for that date": "admin.questionConflict",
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
  "That username is reserved": "error.usernameReserved",
  "You cannot follow yourself": "error.followSelf",
  "That notification does not exist": "error.notificationNotExist",
  "You cannot do that to yourself": "error.selfAction",
  "That follow request does not exist": "error.followRequestNotExist",
  "That collection already exists": "error.collectionExists",
  "That collection does not exist": "error.collectionNotExist",
  "This is private": "error.private",
  "Too many requests. Please try again later.": "error.rateLimited",
  "Too many requests": "error.rateLimited",
  "Invalid email or password": "error.invalidCredentials",
  "Email or password is incorrect": "error.invalidCredentials",
  "User already exists": "error.emailRegistered",
  "User already exists. Use another email.": "error.emailRegistered",
  "Email is already registered": "error.emailRegistered",
  "Invalid email address": "validation.email",
  "Enter a valid domain": "social.domainInvalid",
  "Domain verification changed": "social.domainConflict",
  "Start domain verification first": "social.domainConflict",
  "Too many domain checks": "social.domainLimited",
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
  if (message === "PRIVATE_MESSAGING_REQUIRES_ENCRYPTION") return privateSendingBlocked(language);
  if (Object.hasOwn(en, message)) return translate(language, message as MessageKey);
  const mapped = Object.hasOwn(API_MESSAGE_KEYS, message) ? API_MESSAGE_KEYS[message] : undefined;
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

const I18nContext = createContext<{ language: LanguagePreference; revision: number } | null>(null);

/**
 * Current UI language from preferences. Re-renders when the preference
 * changes in this tab (`incommon:preferences`) or another tab (`storage`).
 */
function useLanguageState() {
  const fromContext = useContext(I18nContext);
  const [language, setLanguageState] = useState<LanguagePreference>(() => getLanguage());
  const [revision, setDictionaryVersion] = useState(0);

  useEffect(() => {
    if (fromContext || dictionaries[language]) return;
    let cancelled = false;
    void loadDictionary(language).then(() => {
      if (!cancelled) setDictionaryVersion((version) => version + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [fromContext, language]);

  useEffect(() => {
    if (fromContext) return;
    const sync = () => setLanguageState(getLanguage());
    sync();
    window.addEventListener(PREFERENCES_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PREFERENCES_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [fromContext]);

  // A loaded chunk must refresh consumers that memoize translated labels,
  // even when the selected language itself did not change.
  return useMemo(() => fromContext ?? { language, revision }, [fromContext, language, revision]);
}

export function useLanguage(): LanguagePreference {
  return useLanguageState().language;
}

export function useI18n(): I18n {
  const state = useLanguageState();
  const { language } = state;
  const t = useCallback(
    (key: TranslateKey, params?: TranslateParams) => translate(state.language, key, params),
    [state],
  );
  const tMessage = useCallback(
    (message: string | null | undefined, fallbackKey?: MessageKey) =>
      localizeMessage(state.language, message, fallbackKey),
    [state],
  );
  const tError = useCallback(
    (error: unknown, fallbackKey?: MessageKey) => localizeError(state.language, error, fallbackKey),
    [state],
  );
  const format = useCallback((value: number) => formatNumber(language, value), [language]);
  return useMemo(
    () => ({ language, locale: language, t, tMessage, tError, formatNumber: format }),
    [language, t, tMessage, tError, format],
  );
}

/** Use the same titles on language changes and during navigation. */
export function titleKeyForPath(pathname: string): MessageKey {
  return routeTitleKey(pathname) ?? "meta.title";
}

function setMeta(selector: string, content: string) {
  document.querySelector(selector)?.setAttribute("content", content);
}

/**
 * Applies the current language to the document: `<html lang>`, the meta
 * description / Open Graph / Twitter tags, and the document title for
 * the current static route. Dynamic route metadata belongs to its own
 * router head. Runs on mount and on every language change, so
 * switching language in Settings updates everything without a reload.
 */
export function applyLanguageToDocument(language: LanguagePreference) {
  document.documentElement.lang = language;
  const titleKey = staticTitleKeyForPath(window.location.pathname);
  if (!titleKey) return;

  const description = translate(
    language,
    window.location.pathname === "/" ? "meta.landingDescription" : "meta.description",
  );
  const title = translate(language, titleKey);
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
  const state = useLanguageState();

  useEffect(() => {
    applyLanguageToDocument(state.language);
  }, [state]);

  return createElement(I18nContext.Provider, { value: state }, children);
}
