import { z } from "zod";

// Validate ASCII before lowercasing; never truncate or turn a human's
// requested handle into a different handle. The DB unique index arbitrates races.
export const usernameSchema = z.string({ error: "validation.usernameMin" })
  .trim()
  .min(3, "validation.usernameMin")
  .max(20, "validation.usernameMax")
  .regex(/^[A-Za-z0-9_]+$/, "validation.usernameChars")
  .transform((value) => value.toLowerCase());

/** True only for a handle already stored in canonical form. A legacy
 *  value like " Alex_1 " parses fine but is not canonical: it must go
 *  through claim/normalization instead of being treated as claimed,
 *  because lookups match the stored value exactly. */
export function isCanonicalUsername(value: unknown): value is string {
  const parsed = usernameSchema.safeParse(value);
  return parsed.success && parsed.data === value;
}

export function canonicalUsername(value: unknown): string | null {
  const parsed = usernameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Handles nobody may claim: staff/impersonation names, the product and
 * company names, and words that collide with routes or system concepts
 * (a profile at /users/by-username/admin must never look official).
 *
 * Deliberately NOT part of usernameSchema: the schema also decides
 * whether a stored handle counts as claimed (isCanonicalUsername, the
 * server gate, the claim dialog). A legacy account that already owns
 * e.g. "admin" keeps it and is never locked out — reservation only
 * blocks claiming or renaming INTO one of these names, which every
 * write path checks separately with isReservedUsername.
 */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  // Staff and impersonation
  "admin", "administrator", "moderator", "mod", "staff", "team",
  "support", "help", "official", "system", "root", "owner", "founder",
  "security", "abuse", "legal", "privacy", "terms", "safety", "trust",
  "verified", "premium", "beta",
  // Product and company
  "blabber", "incommon", "api", "www", "mail", "app", "web", "cdn",
  "static", "assets", "uploads", "internal", "health", "metrics",
  "status", "changelog", "developers", "bots", "studio", "news",
  "blog", "about", "contact", "info", "pricing", "download",
  // Routes and account concepts
  "login", "signup", "register", "auth", "oauth", "callback", "verify",
  "password", "reset", "forgot", "invite", "settings", "profile",
  "account", "user", "users", "home", "explore", "discover", "feed",
  "messages", "notifications", "friends", "events", "spaces", "boards",
  "projects", "search", "onboarding", "bookmarks", "drafts", "live",
  "local", "media", "play", "ask", "apps", "common", "personalize",
  "story", "stories", "post", "posts",
  // System-ish values that must never be a person
  "everyone", "all", "anyone", "nobody", "someone", "anonymous",
  "guest", "deleted", "banned", "suspended", "unknown", "default",
  "null", "undefined", "me", "you", "self", "new", "edit", "delete",
  "create", "update", "follow", "followers", "following",
]);

/** True when the value canonicalizes to a reserved handle. Case and
 *  surrounding whitespace do not dodge the list (" Admin " is reserved). */
export function isReservedUsername(value: unknown): boolean {
  const canonical = canonicalUsername(value);
  return canonical !== null && RESERVED_USERNAMES.has(canonical);
}

/** Wire message for a reserved-handle refusal on tRPC paths; the web
 *  client maps it to error.usernameReserved (lib/i18n API_MESSAGE_KEYS)
 *  and compares against this constant instead of a literal. */
export const USERNAME_RESERVED_MESSAGE = "That username is reserved";
