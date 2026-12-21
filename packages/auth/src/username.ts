import { z } from "zod";

// Validate ASCII before lowercasing; never truncate or turn a human's
// requested handle into a different handle. The DB unique index arbitrates races.
export const usernameSchema = z.string({ error: "validation.usernameMin" })
  .trim()
  .min(3, "validation.usernameMin")
  .max(20, "validation.usernameMax")
  .regex(/^[A-Za-z0-9_]+$/, "validation.usernameChars")
  .transform((value) => value.toLowerCase());
