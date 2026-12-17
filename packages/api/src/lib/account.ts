/**
 * Account & security helpers (Etap 5, docs/account.md). Pure functions
 * only — DB access lives in routers/account.ts, mail/OAuth/2FA wiring in
 * @blabber/auth. Unit-tested in account.test.ts.
 */

/* ------------------------------------------------------------------ */
/* OAuth providers + SMTP presence (env-driven, never guessed)         */
/* ------------------------------------------------------------------ */

export const OAUTH_PROVIDERS = ["google", "github", "apple"] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

const PROVIDER_ENV: Record<OAuthProvider, [string, string]> = {
  google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  github: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
  apple: ["APPLE_CLIENT_ID", "APPLE_CLIENT_SECRET"],
};

/** A provider is offered only when BOTH env values are non-empty. */
export function configuredProviders(
  env: Record<string, string | undefined>,
): Record<OAuthProvider, boolean> {
  const out = {} as Record<OAuthProvider, boolean>;
  for (const provider of OAUTH_PROVIDERS) {
    const [idKey, secretKey] = PROVIDER_ENV[provider];
    out[provider] = Boolean(env[idKey]?.trim() && env[secretKey]?.trim());
  }
  return out;
}

/** SMTP counts as configured only with host + from; auth is optional. */
export function smtpConfigured(env: Record<string, string | undefined>): boolean {
  return Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim());
}

/* ------------------------------------------------------------------ */
/* Deletion grace period                                               */
/* ------------------------------------------------------------------ */

export const DELETION_GRACE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function deletionDate(requestedAt: Date): Date {
  return new Date(requestedAt.getTime() + DELETION_GRACE_DAYS * DAY_MS);
}

// A legacy double-submit can have identical timestamps. On ties, prefer
// evidence of cancellation over an arbitrary active row. New requests
// advance the timestamp under the account lock.
export function latestDeletionOrder() {
  return [
    { requestedAt: "desc" as const },
    { cancelledAt: { sort: "desc" as const, nulls: "last" as const } },
    { id: "desc" as const },
  ];
}

export type DeletionState =
  | { status: "none" }
  | { status: "grace"; requestedAt: Date; deleteAfter: Date; daysLeft: number }
  | { status: "due"; requestedAt: Date; deleteAfter: Date }
  | { status: "cancelled"; requestedAt: Date }
  | { status: "completed"; requestedAt: Date };

export function deletionState(
  row:
    | { requestedAt: Date; deleteAfter: Date; cancelledAt?: Date | null; completedAt?: Date | null }
    | null
    | undefined,
  now: Date = new Date(),
): DeletionState {
  if (!row) return { status: "none" };
  if (row.completedAt) return { status: "completed", requestedAt: row.requestedAt };
  if (row.cancelledAt) return { status: "cancelled", requestedAt: row.requestedAt };
  if (now.getTime() >= row.deleteAfter.getTime()) {
    return { status: "due", requestedAt: row.requestedAt, deleteAfter: row.deleteAfter };
  }
  return {
    status: "grace",
    requestedAt: row.requestedAt,
    deleteAfter: row.deleteAfter,
    daysLeft: Math.ceil((row.deleteAfter.getTime() - now.getTime()) / DAY_MS),
  };
}

/** May the worker hard-delete this request at `now`? */
export function deletionDue(
  row: { deleteAfter: Date; cancelledAt?: Date | null; completedAt?: Date | null },
  now: Date = new Date(),
): boolean {
  return !row.cancelledAt && !row.completedAt && now.getTime() >= row.deleteAfter.getTime();
}

/* ------------------------------------------------------------------ */
/* Per-field profile visibility                                        */
/* ------------------------------------------------------------------ */

export const PROFILE_FIELDS = ["email", "birthday", "location", "website", "followers"] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];
export type FieldVisibility = "everyone" | "followers" | "onlyMe";
export type FieldVisibilityMap = Partial<Record<ProfileField, FieldVisibility>>;

/**
 * Defaults preserve pre-Etap-5 behaviour: email was self-only, birthday
 * followed the showBirthday opt-in (enforced separately), location /
 * website / follower count were public.
 */
export const DEFAULT_FIELD_VISIBILITY: Record<ProfileField, FieldVisibility> = {
  email: "onlyMe",
  birthday: "everyone",
  location: "everyone",
  website: "everyone",
  followers: "everyone",
};

const VISIBILITIES: readonly string[] = ["everyone", "followers", "onlyMe"];

/** Keep only known fields with known values from untrusted JSON. */
export function normalizeFieldVisibility(value: unknown): FieldVisibilityMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: FieldVisibilityMap = {};
  for (const field of PROFILE_FIELDS) {
    const v = (value as Record<string, unknown>)[field];
    if (typeof v === "string" && VISIBILITIES.includes(v)) {
      out[field] = v as FieldVisibility;
    }
  }
  return out;
}

export function effectiveVisibility(
  map: FieldVisibilityMap,
  field: ProfileField,
): FieldVisibility {
  return map[field] ?? DEFAULT_FIELD_VISIBILITY[field];
}

/** `viewerFollowsOwner` = viewer is in the owner's follower set. */
export function fieldVisibleTo(
  map: FieldVisibilityMap,
  field: ProfileField,
  viewer: { isSelf: boolean; viewerFollowsOwner: boolean },
): boolean {
  if (viewer.isSelf) return true;
  const visibility = effectiveVisibility(map, field);
  if (visibility === "everyone") return true;
  if (visibility === "followers") return viewer.viewerFollowsOwner;
  return false;
}

/**
 * Apply field visibility to a profile DTO in place-ish (returns a copy).
 * Hidden fields become null; a hidden follower count becomes null too —
 * callers must not render null as 0.
 *
 * This is the server-side gate for every non-owner representation of a
 * profile (another signed-in user, or the owner's "view as someone
 * else" preview, which must pass `isSelf: false`). Besides the
 * configurable fields it always strips account-private data that has no
 * visibility setting at all — full date of birth, gender, phone number
 * and the raw birthday day/month — so a DTO that accidentally carries
 * them can never leak them to someone else. The owner (`isSelf: true`)
 * keeps the full DTO.
 */
export function applyProfilePrivacy<T extends Record<string, unknown>>(
  dto: T,
  map: FieldVisibilityMap,
  viewer: { isSelf: boolean; viewerFollowsOwner: boolean },
): T {
  if (viewer.isSelf) return dto;
  const out: Record<string, unknown> = { ...dto };
  // Always private, regardless of field-visibility settings.
  out.dateOfBirth = null;
  out.gender = null;
  out.phoneNumber = null;
  out.birthdayDay = null;
  out.birthdayMonth = null;
  if (!fieldVisibleTo(map, "email", viewer)) out.email = null;
  if (!fieldVisibleTo(map, "birthday", viewer)) {
    out.birthday = null;
    out.showBirthday = false;
  }
  if (!fieldVisibleTo(map, "location", viewer)) {
    out.city = null;
    out.country = null;
    // The coarse local region is location data too.
    out.region = null;
  }
  if (!fieldVisibleTo(map, "website", viewer)) out.website = null;
  if (!fieldVisibleTo(map, "followers", viewer)) {
    out.followerCount = null;
    // Mutual-follower identities would reveal the hidden follower set.
    out.mutualFollowers = [];
  }
  return out as T;
}

/* ------------------------------------------------------------------ */
/* New-device login detection                                          */
/* ------------------------------------------------------------------ */

export type LoginFingerprint = { ipAddress?: string | null; userAgent?: string | null };

/** Coarse device identity: user-agent family + IP. Exact UA strings churn
 *  on every browser update, so keep only the platform/browser tokens. */
export function deviceKey(input: LoginFingerprint): string {
  const ua = (input.userAgent ?? "").toLowerCase();
  const platform = /iphone|ipad/.test(ua)
    ? "ios"
    : /android/.test(ua)
      ? "android"
      : /windows/.test(ua)
        ? "windows"
        : /macintosh|mac os/.test(ua)
          ? "macos"
          : /linux/.test(ua)
            ? "linux"
            : "unknown";
  const browser = /edg\//.test(ua)
    ? "edge"
    : /firefox\//.test(ua)
      ? "firefox"
      : /chrome\//.test(ua)
        ? "chrome"
        : /safari\//.test(ua)
          ? "safari"
          : "other";
  return `${platform}/${browser}@${input.ipAddress ?? "unknown"}`;
}

/**
 * A login is a "new device" when the user has logged in before but never
 * with this device key. The very first login is never flagged (it is the
 * account creation sign-in).
 */
export function isNewDevice(previousKeys: readonly string[], current: LoginFingerprint): boolean {
  if (previousKeys.length === 0) return false;
  return !previousKeys.includes(deviceKey(current));
}

/* ------------------------------------------------------------------ */
/* Export media manifest                                               */
/* ------------------------------------------------------------------ */

export type MediaManifestEntry = { url: string; kind: string; sourceId?: string };

/**
 * Collect every media URL the export references into one manifest, so a
 * user (or a script) can download the actual files, not just the JSON.
 * Dedupes by URL, keeps first kind/source.
 */
export function buildMediaManifest(
  entries: Array<{ url?: string | null; kind: string; sourceId?: string }>,
): MediaManifestEntry[] {
  const seen = new Map<string, MediaManifestEntry>();
  for (const entry of entries) {
    const url = entry.url?.trim();
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.set(url, { url, kind: entry.kind, ...(entry.sourceId ? { sourceId: entry.sourceId } : {}) });
  }
  return [...seen.values()];
}
