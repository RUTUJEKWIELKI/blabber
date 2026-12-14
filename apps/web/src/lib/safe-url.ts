/**
 * Only http(s) URLs may become clickable hrefs. Profile fields such as
 * `website` can also be written through Better Auth's additionalFields
 * (sign-up / update-user), bypassing the tRPC profile validation, so a
 * stored `javascript:` value must never reach an anchor. Returns the
 * URL unchanged when safe, otherwise null (render as plain text).
 */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? value.trim() : null;
  } catch {
    return null;
  }
}

export function isHttpUrl(value: string): boolean {
  return safeHttpUrl(value) !== null;
}
