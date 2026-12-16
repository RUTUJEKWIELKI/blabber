// Explicit labels supported in the post editor and For You filters.
// This catalog is not a request to read the UI language or browser locale.
export const FEED_LANGUAGES = [
  "pl", "en", "de", "es", "fr", "uk", "it", "pt-BR", "nl", "cs", "sv", "tr", "ja",
  "ko", "id", "vi", "th", "hi", "ro", "el", "hu", "da", "fi", "nb", "zh-Hans", "zh-Hant",
] as const;
export type FeedLanguage = (typeof FEED_LANGUAGES)[number];
