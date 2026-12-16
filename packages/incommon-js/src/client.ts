import {
  IncommonError, isBotToken, retryAfterSeconds, timeoutMs, trustedOrigin, type IncommonErrorCode,
} from "./transport.js";

export type BotScope = "posts:read" | "posts:write";

export interface BotCredential {
  id: string;
  name: string;
  scopes: BotScope[];
  createdAt: string;
  expiresAt: string;
}

export interface BotIdentity {
  owner: { id: string; username: string | null };
  credential: BotCredential;
}

export interface BotPost {
  id: string;
  content: string;
  createdAt: string;
}

export interface IncommonClientOptions {
  /** The trusted API origin, e.g. http://localhost:3000 in local development. */
  origin: string;
  /** A Bot API bearer token. Keep it server-side. */
  token: string;
  /** Per-request deadline, including body reads. Defaults to 10 seconds. */
  timeoutMs?: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function post(value: unknown): BotPost {
  if (!record(value) || typeof value.id !== "string" ||
      typeof value.content !== "string" || typeof value.createdAt !== "string") {
    throw new IncommonError("invalid_response");
  }
  return { id: value.id, content: value.content, createdAt: value.createdAt };
}

function identity(value: unknown): BotIdentity {
  if (!record(value) || !record(value.owner) || !record(value.credential)) {
    throw new IncommonError("invalid_response");
  }
  const { owner, credential } = value;
  const { id, name, scopes, createdAt, expiresAt } = credential;
  if (typeof owner.id !== "string" || (owner.username !== null && typeof owner.username !== "string") ||
      typeof id !== "string" || typeof name !== "string" || typeof createdAt !== "string" ||
      typeof expiresAt !== "string" || !Array.isArray(scopes) || scopes.length < 1 ||
      scopes.length > 2 || new Set(scopes).size !== scopes.length ||
      !scopes.every((s): s is BotScope => s === "posts:read" || s === "posts:write")) {
    throw new IncommonError("invalid_response");
  }
  return {
    owner: { id: owner.id, username: owner.username },
    credential: { id, name, scopes, createdAt, expiresAt },
  };
}

function botErrorCode(body: unknown): IncommonErrorCode {
  const code = record(body) ? body.error : undefined;
  switch (code) {
    case "invalid_token":
    case "insufficient_scope":
    case "account_unavailable":
    case "invalid_post":
    case "unexpected_query":
    case "rate_limited":
      return code;
    default:
      return "http_error";
  }
}

/** Server-side Bot API v1 client. No automatic retries or browser session cookies. */
export class IncommonClient {
  readonly #base: string;
  readonly #token: string;
  readonly #timeout: number;

  constructor(options: IncommonClientOptions) {
    this.#base = trustedOrigin(options?.origin) + "/api/bots/v1";
    if (!isBotToken(options.token)) throw new IncommonError("invalid_token");
    this.#token = options.token;
    this.#timeout = timeoutMs(options.timeoutMs);
  }

  /** Inspect the owner and granted scopes without publishing anything. */
  async me(): Promise<BotIdentity> {
    return identity(await this.#request("/me"));
  }

  /** Requires posts:read. Returns at most 20 eligible public posts, newest first. */
  async listPosts(): Promise<BotPost[]> {
    const body = await this.#request("/posts");
    if (!record(body) || !Array.isArray(body.posts) || body.posts.length > 20) {
      throw new IncommonError("invalid_response");
    }
    return body.posts.map(post);
  }

  /** Requires posts:write. Publishes immediately and publicly as the token owner. */
  async publishPost(content: string): Promise<BotPost> {
    const text = typeof content === "string" ? content.trim() : "";
    if (!text || text.length > 280 || text.includes("\0")) throw new IncommonError("invalid_post");
    // Match the server's mention parser, including its email exception.
    for (const match of text.matchAll(/@[a-zA-Z0-9_]{3,20}/g)) {
      if (!/[\p{L}\p{N}._%+-]/u.test(text[match.index - 1] ?? "")) {
        throw new IncommonError("invalid_post");
      }
    }
    const body = await this.#request("/posts", text);
    if (!record(body)) throw new IncommonError("invalid_response");
    return post(body.post);
  }

  async #request(path: "/me" | "/posts", content?: string): Promise<unknown> {
    const write = content !== undefined;
    const signal = AbortSignal.timeout(this.#timeout);
    let response: Response;
    try {
      response = await fetch(this.#base + path, {
        method: write ? "POST" : "GET",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal,
        headers: {
          Authorization: "Bearer " + this.#token,
          Accept: "application/json",
          ...(write ? { "Content-Type": "application/json" } : {}),
        },
        body: write ? JSON.stringify({ content }) : undefined,
      });
    } catch {
      throw new IncommonError(signal.aborted ? "timeout" : "network_error");
    }

    const { status } = response;
    const retry = retryAfterSeconds(response.headers);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (signal.aborted) throw new IncommonError("timeout", status, retry);
      if (response.ok) throw new IncommonError("invalid_response", status);
      // An intermediary may send an empty body or HTML instead of an API error.
    }
    if (!response.ok) {
      throw new IncommonError(status === 429 ? "rate_limited" : botErrorCode(body), status, retry);
    }
    if (status !== (write ? 201 : 200)) throw new IncommonError("invalid_response", status);
    return body;
  }
}
