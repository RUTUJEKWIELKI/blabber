export type IncommonErrorCode =
  | "invalid_origin" | "invalid_timeout" | "invalid_token" | "invalid_post"
  | "invalid_response" | "unexpected_query" | "insufficient_scope" | "account_unavailable"
  | "rate_limited" | "http_error" | "network_error" | "timeout"
  | "invalid_oauth_request" | "invalid_oauth_callback" | "invalid_state"
  | "access_denied" | "invalid_grant" | "invalid_scope" | "invalid_client" | "invalid_request";

/** A sanitized failure; no raw request, response, URL, credentials or nested cause. */
export class IncommonError extends Error {
  constructor(
    public readonly code: IncommonErrorCode,
    public readonly status?: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super("incommon.js: " + code + (status === undefined ? "" : " (HTTP " + status + ")"));
    this.name = "IncommonError";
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
