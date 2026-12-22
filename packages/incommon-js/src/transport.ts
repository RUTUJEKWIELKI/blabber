export type IncommonErrorCode =
  | "invalid_origin" | "invalid_timeout" | "invalid_token" | "invalid_post"
  | "invalid_response" | "unexpected_query" | "insufficient_scope" | "account_unavailable"
  | "rate_limited" | "http_error" | "network_error" | "timeout"
  | "invalid_oauth_request" | "invalid_oauth_callback" | "invalid_state"
  | "access_denied" | "invalid_grant" | "invalid_scope" | "invalid_client" | "invalid_request"
  // Session (tRPC) client
  | "unknown_procedure" | "unauthorized" | "forbidden" | "not_found" | "conflict"
  | "bad_request" | "precondition_failed" | "payload_too_large" | "username_required"
  | "username_taken" | "username_reserved" | "invalid_username" | "content_policy"
  // Bot inbox (DM) client
  | "dm_token_required" | "thread_unavailable" | "reply_not_allowed"
  | "refresh_required" | "inbox_unavailable";

export interface IncommonErrorDetails {
  /** tRPC procedure path that failed, when known. */
  procedure?: string;
  /** Raw tRPC error code from the server (e.g. "CONFLICT"), when present. */
  trpcCode?: string;
  /**
   * The server's user-facing error message (a documented contract, e.g.
   * "That username is reserved"). Never contains credentials or bodies.
   */
  serverMessage?: string;
}

/** A sanitized failure; no raw request, response, URL, credentials or nested cause. */
export class IncommonError extends Error {
  readonly procedure?: string;
  readonly trpcCode?: string;
  readonly serverMessage?: string;

  constructor(
    public readonly code: IncommonErrorCode,
    public readonly status?: number,
    public readonly retryAfterSeconds?: number,
    details: IncommonErrorDetails = {},
  ) {
    super("incommon.js: " + code + (status === undefined ? "" : " (HTTP " + status + ")") +
      (details.serverMessage ? ": " + details.serverMessage : ""));
    this.name = "IncommonError";
    this.procedure = details.procedure;
    this.trpcCode = details.trpcCode;
    this.serverMessage = details.serverMessage;
  }
}

/** Accept an operator-confirmed origin only, never a request path or userinfo. */
export function trustedOrigin(input: string): string {
  if (typeof input !== "string" || !/^https?:\/\/[^\\/?#@\s\p{Cc}]+\/?$/u.test(input)) {
    throw new IncommonError("invalid_origin");
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new IncommonError("invalid_origin");
  }
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new IncommonError("invalid_origin");
  }
  return url.origin;
}

export function timeoutMs(value = 10_000): number {
  if (!Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new IncommonError("invalid_timeout");
  }
  return value;
}

export function isBotToken(value: unknown): value is string {
  return typeof value === "string" && /^ibot_(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{64})$/.test(value);
}

export function retryAfterSeconds(headers: Headers): number | undefined {
  const value = headers.get("Retry-After");
  if (!value) return undefined;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  const time = Date.parse(value);
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - Date.now()) / 1000)) : undefined;
}

export function isBotDmToken(value: unknown): value is string {
  return typeof value === "string" && /^ibdm_(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{64})$/.test(value);
}
