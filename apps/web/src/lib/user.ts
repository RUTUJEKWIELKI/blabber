export function getProfileInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  const initials = parts
    .map((part) => part.match(/[\p{L}\p{N}]/u)?.[0] ?? "")
    .join("")
    .toUpperCase();

  return initials || "B";
}

const AVATAR_TOKEN_COUNT = 6;

/** Deterministic avatar colour token (1-6) derived from the display name. */
export function getAvatarToken(name: string): number {
  let hash = 0;
  for (const char of name.trim().toLowerCase()) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return (hash % AVATAR_TOKEN_COUNT) + 1;
}
