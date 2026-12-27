import { securePathClass } from "./e2ee/secure-paths";
import type { MessageKey } from "@/lib/i18n";
import { normalizePathname } from "@/lib/navigation";

/**
 * Optimistic page titles for route transitions (A08).
 *
 * The document title used to stay on the previous page until the new
 * route finished loading, so the tab contradicted the URL. The auth
 * layout looks the destination up here on `onBeforeNavigate` and sets
 * the title immediately; the route's own `head()` then confirms it
 * (same keys, so no flicker between two different titles).
 */
const TITLE_KEYS: Record<string, MessageKey> = {
  home: "title.home",
  explore: "title.explore",
  search: "title.search",
  notifications: "title.notifications",
  messages: "title.messages",
  bookmarks: "title.bookmarks",
  drafts: "title.drafts",
  profile: "title.profile",
  settings: "title.settings",
  apps: "botOAuth.title",
  developers: "title.developers",
  status: "title.status",
  posts: "title.post",
  tags: "title.hashtag",
  live: "live.pageTitle",
  daily: "title.daily",
  play: "nav.play",
  projects: "title.projects",
  "time-capsule": "title.timeCapsule",
  ask: "title.ask",
  events: "title.events",
  feeds: "title.feeds",
  boards: "title.boards",
  studio: "title.studio",
  spaces: "title.spaces",
  local: "title.local",
  "common-ground": "title.commonGround",
  common: "beta5.titleCommon",
  admin: "title.admin",
  friends: "social.titleFriends",
  media: "beta5.titleMedia",
  personalize: "beta5.titlePersonalize",
  onboarding: "design.onboardingTitle",
  users: "title.profile",
  bots: "botAccounts.pageTitle",
  login: "title.signIn",
  register: "title.createAccount",
  "forgot-password": "title.forgotPassword",
  "reset-password": "title.resetPassword",
  help: "beta7.titleHelp",
  changelog: "beta7.titleChangelog",
};

/** Title message key for a pathname, or null when the route has none. */
export function titleKeyForPath(pathname: string): MessageKey | null {
  const segment = normalizePathname(pathname).split("/")[1] ?? "";
  return Object.hasOwn(TITLE_KEYS, segment) ? TITLE_KEYS[segment] ?? null : null;
}

/** Static document metadata must not replace titles owned by detail routes. */
export function staticTitleKeyForPath(pathname: string): MessageKey | null {
  const path = normalizePathname(pathname);
  if (path === "/") return "meta.title";
  return path.indexOf("/", 1) === -1 ? titleKeyForPath(path) : null;
}

/**
 * A transition worth showing a skeleton for: the path actually
 * changes. Search-param-only navigation (settings section, bookmark
 * collection, project detail) keeps the current page mounted and
 * must not flash a skeleton over it.
 */
export function isPathTransition(fromPathname: string, toPathname: string): boolean {
  return normalizePathname(fromPathname) !== normalizePathname(toPathname);
}

/** The normal inbox and its floating hosts never mount on setup or isolated messaging pages. */
export function authPageMode(pathname: string, authenticated: boolean) {
  if (!authenticated) return "isolated";
  const segment = normalizePathname(pathname).split("/")[1];
  if (segment === "onboarding" || securePathClass(pathname) !== "ordinary") return "isolated";
  return segment === "admin" ? "admin" : "workspace";
}
