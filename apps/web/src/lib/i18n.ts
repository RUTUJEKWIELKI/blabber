import { useEffect, useState } from "react";

import { getLanguage, PREFERENCES_EVENT, type LanguagePreference } from "./preferences";

export const labels = {
  en: {
    home: "Home",
    search: "Search",
    notifications: "Notifications",
    bookmarks: "Bookmarks",
    profile: "Profile",
    explore: "Explore",
    drafts: "Drafts",
    settings: "Settings",
    status: "Status",
    posts: "Posts",
    replies: "Replies",
    likes: "Likes",
    followers: "Followers",
    following: "Following",
    trending: "Trending",
    peopleToFollow: "People to follow",
    shortcuts: "Keyboard shortcuts",
  },
  pl: {
    home: "Strona główna",
    search: "Szukaj",
    notifications: "Powiadomienia",
    bookmarks: "Zakładki",
    profile: "Profil",
    explore: "Odkrywaj",
    drafts: "Szkice",
    settings: "Ustawienia",
    status: "Status",
    posts: "Wpisy",
    replies: "Odpowiedzi",
    likes: "Polubienia",
    followers: "Obserwujący",
    following: "Obserwowani",
    trending: "Na czasie",
    peopleToFollow: "Kogo obserwować",
    shortcuts: "Skróty klawiaturowe",
  },
} as const;

export type LabelKey = keyof (typeof labels)["en"];

export function t(language: LanguagePreference, key: LabelKey): string {
  return labels[language][key] ?? labels.en[key];
}

/**
 * Current UI language from preferences. Re-renders when the preference
 * changes in this tab (`incommon:preferences`) or another tab (`storage`).
 */
export function useLanguage(): LanguagePreference {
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

  return language;
}
