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
