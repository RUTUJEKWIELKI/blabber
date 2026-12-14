import { z } from "zod";

/**
 * Search-param schemas that never throw. A hand-crafted or stale URL
 * (overlong token, `?q=123`, unknown tab) must degrade to "param absent"
 * instead of replacing the whole page with the route error boundary —
 * TanStack Router treats a throwing validateSearch as a load error.
 */
export function optionalStringParam(maxLength: number) {
  return z
    .string()
    .transform((value) => value.slice(0, maxLength))
    .optional()
    .catch(undefined);
}

export function optionalEnumParam<T extends string>(values: readonly [T, ...T[]]) {
  return z.enum(values).optional().catch(undefined);
}
