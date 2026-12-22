/**
 * Error masking + log sanitization.
 *
 * Clients only ever see a generic message for INTERNAL_SERVER_ERROR:
 * Prisma/driver messages carry table names, constraint details and
 * sometimes the offending user values. The same values must not land
 * in server logs or the admin ErrorLog either, so everything persisted
 * or printed goes through sanitizeErrorText / safeErrorSummary.
 */

export const GENERIC_INTERNAL_ERROR_MESSAGE = "Internal server error";

type ErrorShape = {
  message: string;
  data?: Record<string, unknown> & { stack?: string };
};

/** tRPC errorFormatter body: mask internal errors, keep the rest. */
export function maskTrpcErrorShape<T extends ErrorShape>(shape: T, errorCode: string): T {
  if (errorCode !== "INTERNAL_SERVER_ERROR") return shape;
  return {
    ...shape,
    message: GENERIC_INTERNAL_ERROR_MESSAGE,
    data: { ...shape.data, stack: undefined },
  };
}

/**
 * Strip credentials and user values from an error message/stack before
 * it is logged or stored: URL query strings (presigned URLs, invite
 * tokens), bearer tokens, key=value secrets, connection-string
 * passwords, email addresses, and Prisma invocation blocks (which echo
 * the query arguments verbatim).
 */
export function sanitizeErrorText(text: string): string {
  return text
    .replace(/Invalid `[^`]*` invocation:[\s\S]*$/, "Invalid database invocation [redacted]")
    .replace(/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/g, "$1?[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s"'/@]+(?::[^\s"'/@]*)?@/gi, "$1[redacted]@")
    .replace(
      /\b(token|secret|password|passwd|api[_-]?key|authorization|cookie|signature|x-amz-[\w-]+)(\s*[:=]\s*)[^\s,;"']+/gi,
      "$1$2[redacted]",
    )
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]");
}

/**
 * One-line, value-free summary for console logs: error class and code
 * only, never the message (which may embed user input or credentials,
 * e.g. a Redis URL with its password).
 */
export function safeErrorSummary(error: unknown): string {
  if (typeof error !== "object" || error === null) return "unknown error";
  const name = error instanceof Error ? error.name : "Error";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && code ? `${name} (${code})` : name;
}
