import { isReservedUsername, usernameSchema } from "./username";

/**
 * Sanitizes the user additionalFields that Better Auth accepts on
 * sign-up and update-user. Those endpoints bypass the tRPC profile
 * validation, so without this a direct API call could store e.g.
 * `website: "javascript:..."` (later rendered as a profile link), a
 * 100k-char bio, or a username the rest of the app rejects.
 *
 * Invalid optional values are dropped (key removed), never stored;
 * valid values are trimmed/normalized to the same limits the tRPC
 * updateProfile procedure enforces. Unknown keys pass through untouched
 * (email, name, image handling stays with Better Auth / OAuth).
 */
const GENDERS = ["Female", "Male", "Non-binary", "Other", "Prefer not to say"];

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function cleanHttpUrl(value: unknown, max: number): string | undefined {
  const text = cleanText(value, max);
  if (!text) return undefined;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? text : undefined;
  } catch {
    return undefined;
  }
}

export function sanitizeProfileFields<T extends Record<string, unknown>>(data: T): T {
  const out: Record<string, unknown> = { ...data };
  const set = (key: string, value: unknown) => {
    if (value === undefined) delete out[key];
    else out[key] = value;
  };

  if ("website" in out) set("website", cleanHttpUrl(out.website, 200));
  if ("image" in out && out.image !== null) set("image", cleanHttpUrl(out.image, 500));
  if ("bio" in out) set("bio", cleanText(out.bio, 160));
  if ("country" in out) set("country", cleanText(out.country, 60));
  if ("city" in out) set("city", cleanText(out.city, 60));
  if ("gender" in out) {
    set("gender", typeof out.gender === "string" && GENDERS.includes(out.gender) ? out.gender : undefined);
  }
  if ("phoneNumber" in out) {
    const phone = cleanText(out.phoneNumber, 20);
    set("phoneNumber", phone && /^\+?[0-9\s\-()]{7,20}$/.test(phone) ? phone : undefined);
  }
  if ("username" in out) {
    const username = usernameSchema.safeParse(out.username);
    // Reserved handles are dropped here as a backstop (OAuth imports,
    // direct adapter writes); the signup/update-user hook rejects them
    // with a proper error before this sanitizer ever sees them. A
    // legacy owner re-submitting their own reserved handle loses the
    // field from the update, which keeps the stored value untouched.
    set("username", username.success && !isReservedUsername(username.data)
      ? username.data : undefined);
  }
  if ("dateOfBirth" in out && out.dateOfBirth != null) {
    const date = out.dateOfBirth instanceof Date ? out.dateOfBirth : new Date(String(out.dateOfBirth));
    const thirteenth = Number.isNaN(date.getTime())
      ? null
      : new Date(Date.UTC(date.getUTCFullYear() + 13, date.getUTCMonth(), date.getUTCDate()));
    set("dateOfBirth", thirteenth && thirteenth <= new Date() ? date : undefined);
  }
  return out as T;
}
