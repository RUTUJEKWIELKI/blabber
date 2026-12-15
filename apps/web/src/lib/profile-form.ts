/**
 * Prefill values for the account/profile edit form (/settings).
 *
 * The profile query (owner DTO from the API) is the source of truth.
 * The auth session is only a first-paint fallback: its additional
 * fields can be missing or stale (e.g. a username set through the API
 * after sign-in), which used to leave Username empty in the form even
 * though the account had one — and saving then cleared it server-side.
 */

export type ProfileFormValues = {
  name: string;
  username: string;
  bio: string;
  isBusiness: boolean;
  website: string;
  country: string;
  city: string;
  gender: string;
  dateOfBirth: string;
};

type ProfileLike = {
  name?: string | null;
  username?: string | null;
  bio?: string | null;
  isBusiness?: boolean;
  website?: string | null;
  country?: string | null;
  city?: string | null;
  gender?: string | null;
  dateOfBirth?: string | Date | null;
};

export function toDateInputValue(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

export function profileFormValues(source: ProfileLike): ProfileFormValues {
  return {
    name: source.name ?? "",
    username: source.username ?? "",
    bio: source.bio ?? "",
    isBusiness: source.isBusiness ?? false,
    website: source.website ?? "",
    country: source.country ?? "",
    city: source.city ?? "",
    gender: source.gender ?? "",
    dateOfBirth: toDateInputValue(source.dateOfBirth),
  };
}

/**
 * Prefill exactly once, when the profile first loads, and never over
 * edits the user already made. Later refetches/invalidations (e.g.
 * after saving another settings section) must not clobber typing.
 */
export type ProfileTabId = "posts" | "replies" | "likes" | "bookmarks" | "reposts";

/** Bookmarks are owner-only; a preview/stranger view never gets the tab. */
export function profileTabIds(isSelf: boolean): ProfileTabId[] {
  return ["posts", "replies", "likes", "reposts", ...(isSelf ? ["bookmarks" as const] : [])];
}

export function shouldPrefillProfileForm({
  alreadyPrefilled,
  profileLoaded,
  formDirty,
}: {
  alreadyPrefilled: boolean;
  profileLoaded: boolean;
  formDirty: boolean;
}): boolean {
  return profileLoaded && !alreadyPrefilled && !formDirty;
}
