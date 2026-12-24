/**
 * Central route -> navigation mapping (A07).
 *
 * The shell derives the active navigation item from the current
 * pathname only. Route components used to hand-pass an `activePage`
 * prop and several passed the wrong section (/live highlighted
 * Messages, /boards highlighted Bookmarks, ...), so the prop is now
 * ignored and this table is the single source of truth. It covers
 * every route in the app: routes that are not a navigation section
 * (public pages, onboarding, post/user detail) map to `null` so no
 * item is falsely marked `aria-current="page"`.
 */

export type NavPage =
  | "home"
  | "explore"
  | "search"
  | "notifications"
  | "messages"
  | "bookmarks"
  | "drafts"
  | "profile"
  | "live"
  | "daily"
  | "play"
  | "projects"
  | "friends"
  | "spaces"
  | "boards"
  | "studio"
  | "feeds"
  | "events"
  | "local"
  | "ask"
  | "timeCapsule"
  | "commonGround"
  | "common"
  | "media"
  | "personalize"
  | "settings"
  | "apps"
  | "developers"
  | "status"
  | "admin";

/** First path segment -> navigation page. */
const SEGMENT_PAGES: Record<string, NavPage> = {
  home: "home",
  explore: "explore",
  search: "search",
  notifications: "notifications",
  messages: "messages",
  bookmarks: "bookmarks",
  drafts: "drafts",
  profile: "profile",
  live: "live",
  daily: "daily",
  play: "play",
  projects: "projects",
  friends: "friends",
  spaces: "spaces",
  boards: "boards",
  studio: "studio",
  feeds: "feeds",
  events: "events",
  local: "local",
  ask: "ask",
  "time-capsule": "timeCapsule",
  "common-ground": "commonGround",
  common: "common",
  media: "media",
  personalize: "personalize",
  settings: "settings",
  apps: "apps",
  developers: "developers",
  status: "status",
  admin: "admin",
  // Hashtag pages are part of discovery.
  tags: "explore",
};

/**
 * Routes with deliberately no navigation item: the landing page and
 * auth pages have no shell nav, onboarding is a setup flow, and a
 * post or another person's profile is not "your" Home/Profile page.
 */
const NO_NAV_SEGMENTS = new Set([
  "login",
  "register",
  "forgot-password",
  "reset-password",
  "changelog",
  "help",
  "terms",
  "privacy",
  "community-guidelines",
  "cookies",
  "compare",
  "onboarding",
  "posts",
  "users",
]);

/**
 * Normalize a pathname (or a full path with query/hash) for mapping:
 * query params and hash never change the active section, duplicate
 * and trailing slashes collapse, segments are URI-decoded.
 */
export function normalizePathname(path: string): string {
  const withoutQuery = path.split(/[?#]/, 1)[0] ?? "";
  const segments = withoutQuery
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  return `/${segments.join("/")}`;
}

/**
 * Active navigation page for a pathname, including nested routes
 * (/messages/<id> -> messages). Unknown routes map to null.
 */
export function navPageForPath(path: string): NavPage | null {
  const segment = normalizePathname(path).split("/")[1] ?? "";
  if (!segment || NO_NAV_SEGMENTS.has(segment)) return null;
  return SEGMENT_PAGES[segment] ?? null;
}

/** Every route path in the app and its expected navigation page. */
export const ROUTE_NAV_PAGES: ReadonlyArray<readonly [string, NavPage | null]> = [
  ["/", null],
  ["/login", null],
  ["/register", null],
  ["/forgot-password", null],
  ["/reset-password", null],
  ["/changelog", null],
  ["/help", null],
  ["/terms", null],
  ["/privacy", null],
  ["/community-guidelines", null],
  ["/cookies", null],
  ["/compare", null],
  ["/onboarding", null],
  ["/home", "home"],
  ["/explore", "explore"],
  ["/search", "search"],
  ["/notifications", "notifications"],
  ["/messages", "messages"],
  ["/messages/conversation-1", "messages"],
  ["/bookmarks", "bookmarks"],
  ["/drafts", "drafts"],
  ["/profile", "profile"],
  ["/profile/user-1", "profile"],
  ["/settings", "settings"],
  ["/apps", "apps"],
  ["/developers", "developers"],
  ["/personalize", "personalize"],
  ["/live", "live"],
  ["/daily", "daily"],
  ["/play", "play"],
  ["/projects", "projects"],
  ["/friends", "friends"],
  ["/spaces", "spaces"],
  ["/boards", "boards"],
  ["/studio", "studio"],
  ["/feeds", "feeds"],
  ["/events", "events"],
  ["/local", "local"],
  ["/ask", "ask"],
  ["/time-capsule", "timeCapsule"],
  ["/common-ground", "commonGround"],
  ["/common", "common"],
  ["/media", "media"],
  ["/status", "status"],
  ["/admin", "admin"],
  ["/tags/fotografia", "explore"],
  ["/posts/post-1", null],
  ["/bots/bot-1", null],
  ["/users/user-1", null],
  ["/users/by-username/ktos", null],
];
