import {
  IncommonError, isBotDmToken, retryAfterSeconds, timeoutMs, trustedOrigin,
  type IncommonErrorCode,
} from "./transport.js";

/**
 * Bot DM inbox client (Bot API v1 /inbox), authenticated with a direct
 * message token (`ibdm_…`) — a different credential from the posts
 * token IncommonClient uses. Threads are opaque: listings carry no
 * names, emails or previews, and a bot can only reply inside a thread
 * a human opened, while its reply window is open.
 */

export interface BotThread {
  threadId: string;
  updatedAt: string;
  canReply: boolean;
}

export interface BotMessage {
  id: string;
  fromBot: boolean;
  content: string;
  createdAt: string;
}

export interface IncommonBotInboxOptions {
  /** The trusted API origin, e.g. http://localhost:3000 in local development. */
  origin: string;
  /** A Bot DM bearer token (`ibdm_…`). Keep it server-side. */
  token: string;
  /** Per-request deadline, including body reads. Defaults to 10 seconds. */
  timeoutMs?: number;
}

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function thread(value: unknown): BotThread {
  if (!record(value) || typeof value.threadId !== "string" ||
      typeof value.updatedAt !== "string" || typeof value.canReply !== "boolean") {
    throw new IncommonError("invalid_response");
  }
  return { threadId: value.threadId, updatedAt: value.updatedAt, canReply: value.canReply };
}

function message(value: unknown): BotMessage {
  if (!record(value) || typeof value.id !== "string" || typeof value.fromBot !== "boolean" ||
      typeof value.content !== "string" || typeof value.createdAt !== "string") {
    throw new IncommonError("invalid_response");
  }
  return { id: value.id, fromBot: value.fromBot, content: value.content, createdAt: value.createdAt };
}

function page<T>(body: unknown, key: string, parse: (value: unknown) => T): { items: T[]; next: string | null } {
  if (!record(body) || !Array.isArray(body[key]) || body[key].length > 30 ||
      (body.next !== null && typeof body.next !== "string")) {
    throw new IncommonError("invalid_response");
  }
  return { items: body[key].map(parse), next: body.next as string | null };
}

const INBOX_ERRORS: Record<string, IncommonErrorCode> = {
  dm_token_required: "dm_token_required",
  thread_unavailable: "thread_unavailable",
  reply_not_allowed: "reply_not_allowed",
  refresh_required: "refresh_required",
  rate_limited: "rate_limited",
  content_policy: "content_policy",
  invalid_request: "invalid_request",
  inbox_unavailable: "inbox_unavailable",
};

export class IncommonBotInboxClient {
  readonly #base: string;
  readonly #token: string;
  readonly #timeout: number;

  constructor(options: IncommonBotInboxOptions) {
    this.#base = trustedOrigin(options?.origin) + "/api/bots/v1/inbox";
    if (!isBotDmToken(options.token)) throw new IncommonError("invalid_token");
    this.#token = options.token;
    this.#timeout = timeoutMs(options.timeoutMs);
  }

  /** Threads a human opened with this bot, newest first. Pass `next` back as `before`. */
  async listThreads(before?: string): Promise<{ threads: BotThread[]; next: string | null }> {
    const body = await this.#request("", before);
    const { items, next } = page(body, "threads", thread);
    return { threads: items, next };
  }

  /** One thread's messages, newest first, with its reply state. */
  async readThread(threadId: string, before?: string): Promise<{
    threadId: string | null; blocked: boolean; canSend: boolean;
    messages: BotMessage[]; next: string | null;
  }> {
    this.#checkThreadId(threadId);
    const body = await this.#request("/" + threadId, before);
    if (!record(body) || typeof body.blocked !== "boolean" || typeof body.canSend !== "boolean" ||
        (body.threadId !== null && typeof body.threadId !== "string")) {
      throw new IncommonError("invalid_response");
    }
    const { items, next } = page(body, "messages", message);
    return {
      threadId: body.threadId as string | null,
      blocked: body.blocked, canSend: body.canSend, messages: items, next,
    };
  }

  /** Reply inside an existing thread. Content is trimmed, 1–1500 chars. */
  async sendMessage(threadId: string, content: string): Promise<BotMessage> {
    this.#checkThreadId(threadId);
    const text = typeof content === "string" ? content.trim() : "";
    if (!text || text.length > 1500 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(text)) {
      throw new IncommonError("invalid_request");
    }
    return message(await this.#request("/" + threadId, undefined, text));
  }

  #checkThreadId(threadId: string): void {
    if (typeof threadId !== "string" || !THREAD_ID.test(threadId)) {
      throw new IncommonError("invalid_request");
    }
  }

  async #request(path: string, before?: string, content?: string): Promise<unknown> {
    if (before !== undefined && !THREAD_ID.test(before)) {
      throw new IncommonError("invalid_request");
    }
    const write = content !== undefined;
    const signal = AbortSignal.timeout(this.#timeout);
    let response: Response;
    try {
      response = await fetch(this.#base + path + (before ? "?before=" + before : ""), {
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
    const retry = retryAfterSeconds(response.headers);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (signal.aborted) throw new IncommonError("timeout", response.status, retry);
      if (response.ok) throw new IncommonError("invalid_response", response.status);
    }
    if (!response.ok) {
      const serverCode = record(body) && typeof body.error === "string" ? body.error : "";
      throw new IncommonError(
        response.status === 429 ? "rate_limited" : INBOX_ERRORS[serverCode] ?? "http_error",
        response.status, retry);
    }
    if (response.status !== (write ? 201 : 200)) {
      throw new IncommonError("invalid_response", response.status);
    }
    return body;
  }
}
