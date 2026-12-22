import { PROCEDURES, procedureKind, type ProcedurePath } from "./procedures.js";
import {
  IncommonError, retryAfterSeconds, storageHostsOption, timeoutMs, trustedOrigin,
  validateUploadUrl, type IncommonErrorCode,
} from "./transport.js";

/**
 * Session client: the full tRPC API (every procedure in the generated
 * manifest) plus email auth, presigned uploads and the realtime SSE
 * stream, authenticated with the same session cookie the web app uses.
 *
 * This is the user-account counterpart of the Bot API client
 * (IncommonClient): a session acts as the signed-in user with all of
 * that user's permissions, so keep the cookie server-side exactly like
 * a bot token. The server still enforces ownership, roles, suspension
 * and the username gate on every procedure.
 */

export interface IncommonSessionOptions {
  /** The trusted API origin, e.g. http://localhost:3000 in local development. */
  origin: string;
  /**
   * Existing session cookie header value ("better-auth.session_token=…"),
   * e.g. restored from your own storage. signIn/signUp refresh it from
   * Set-Cookie; read it back with client.cookie.
   */
  cookie?: string;
  /** Per-request deadline, including body reads. Defaults to 10 seconds. */
  timeoutMs?: number;
  /**
   * Optional allowlist of storage hostnames uploadMedia may PUT to
   * (exact hosts, or "*.example.com" for subdomains). The presigned
   * uploadUrl is always required to be https (http only on loopback);
   * set this to also pin uploads to your bucket/CDN host.
   */
  storageHosts?: string[];
}

export interface SessionUser {
  id: string;
  email?: string;
  name?: string;
  username?: string | null;
  [key: string]: unknown;
}

export interface SignUpInput {
  name: string;
  email: string;
  password: string;
  /** Required: 3–20 ASCII letters, digits or underscores; reserved names are refused. */
  username: string;
  [key: string]: unknown;
}

export type UploadPurpose =
  | "post" | "publicPost" | "avatar" | "banner" | "chat" | "story" | "sticker";

export interface PresignedUpload {
  uploadUrl: string;
  /** Empty for private (chat) uploads: there is no public URL to store. */
  publicUrl: string;
  key: string;
  expiresIn: number;
  /** Cache-Control header the PUT must send verbatim (private for chat). */
  cacheControl?: string;
}

export interface RealtimeEvent {
  type: string;
  [key: string]: unknown;
}

/** One callable procedure: input is the tRPC input, output its result. */
export type ProcedureCall = <TOutput = unknown>(input?: unknown) => Promise<TOutput>;

/**
 * Nested view of every procedure, mirroring the router namespaces:
 * `client.api.user.claimMyUsername({ expectedUserId, username })`,
 * `client.api.beta.community.…`, root procedures like
 * `client.api.healthCheck()`.
 */
export type ProcedureApi = {
  [path in ProcedurePath]: ProcedureCall;
} & Record<string, unknown>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const TRPC_ERROR_CODES: Record<string, IncommonErrorCode> = {
  UNAUTHORIZED: "unauthorized",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "not_found",
  CONFLICT: "conflict",
  BAD_REQUEST: "bad_request",
  PRECONDITION_FAILED: "precondition_failed",
  PAYLOAD_TOO_LARGE: "payload_too_large",
  TOO_MANY_REQUESTS: "rate_limited",
};

/** Map a tRPC error envelope to a sanitized IncommonError. */
function trpcError(body: unknown, status: number, retry: number | undefined, procedure: string) {
  const error = record(body) && record(body.error) ? body.error : {};
  const data = record(error.data) ? error.data : {};
  const trpcCode = typeof data.code === "string" ? data.code : undefined;
  const serverMessage = typeof error.message === "string" ? error.message.slice(0, 500) : undefined;
  let code: IncommonErrorCode =
    (trpcCode && TRPC_ERROR_CODES[trpcCode]) || (status === 429 ? "rate_limited" : "http_error");
  // Documented message contracts get stable SDK codes.
  if (serverMessage === "Username required") code = "username_required";
  else if (serverMessage === "That username is already taken") code = "username_taken";
  else if (serverMessage === "That username is reserved") code = "username_reserved";
  return new IncommonError(code, status, retry, { procedure, trpcCode, serverMessage });
}

/** Map a Better Auth error body ({ code, message }) to an IncommonError. */
function authError(body: unknown, status: number, retry: number | undefined) {
  const obj = record(body) ? body : {};
  const serverCode = typeof obj.code === "string" ? obj.code : undefined;
  const serverMessage = typeof obj.message === "string" ? obj.message.slice(0, 500) : undefined;
  const code: IncommonErrorCode =
    serverCode === "USERNAME_TAKEN" ? "username_taken"
    : serverCode === "USERNAME_RESERVED" ? "username_reserved"
    : serverCode === "INVALID_USERNAME" ? "invalid_username"
    : status === 429 ? "rate_limited"
    : status === 401 ? "unauthorized"
    : status === 403 ? "forbidden"
    : status === 409 ? "conflict"
    : status === 400 || status === 422 ? "bad_request"
    : "http_error";
  return new IncommonError(code, status, retry, { trpcCode: serverCode, serverMessage });
}

export class IncommonSessionClient {
  readonly #origin: string;
  readonly #timeout: number;
  readonly #storageHosts: string[] | undefined;
  #cookie: string | undefined;
  /** Every tRPC procedure, grouped by router namespace. */
  readonly api: ProcedureApi;

  constructor(options: IncommonSessionOptions) {
    this.#origin = trustedOrigin(options?.origin);
    this.#timeout = timeoutMs(options.timeoutMs);
    this.#storageHosts = storageHostsOption(options.storageHosts);
    if (options.cookie !== undefined &&
        (typeof options.cookie !== "string" || /[\r\n]/.test(options.cookie))) {
      throw new IncommonError("invalid_request");
    }
    this.#cookie = options.cookie;
    this.api = this.#buildApi();
  }

  /** Current session cookie header value, for persisting between runs. */
  get cookie(): string | undefined {
    return this.#cookie;
  }

  #buildApi(): ProcedureApi {
    const root: Record<string, unknown> = {};
    for (const { path } of PROCEDURES) {
      const parts = path.split(".");
      let node = root;
      for (const part of parts.slice(0, -1)) {
        node = (node[part] ??= {}) as Record<string, unknown>;
      }
      node[parts[parts.length - 1]!] = (input?: unknown) => this.call(path, input);
    }
    return root as ProcedureApi;
  }

  /**
   * Call any tRPC procedure by path ("user.myUsername",
   * "upload.deleteUpload", …). Queries go as GET with a JSON `input`
   * query parameter, mutations as POST with a JSON body — the same
   * wire format the web client uses, minus batching.
   */
  async call<TOutput = unknown>(path: ProcedurePath, input?: unknown): Promise<TOutput> {
    const kind = procedureKind(path);
    if (!kind) throw new IncommonError("unknown_procedure", undefined, undefined, { procedure: path });
    const query = kind === "query";
    const url = this.#origin + "/trpc/" + path +
      (query && input !== undefined ? "?input=" + encodeURIComponent(JSON.stringify(input)) : "");
    const { body } = await this.#request(url, {
      method: query ? "GET" : "POST",
      body: query ? undefined : JSON.stringify(input ?? null),
    }, path);
    if (!record(body) || !record(body.result) || !("data" in body.result)) {
      throw new IncommonError("invalid_response", undefined, undefined, { procedure: path });
    }
    return body.result.data as TOutput;
  }

  /* ------------------------------ auth ------------------------------ */

  /** Create an account (username required) and keep the session cookie. */
  async signUp(input: SignUpInput): Promise<{ user: SessionUser }> {
    const body = await this.#auth("/api/auth/sign-up/email", input);
    return { user: (body as { user: SessionUser }).user };
  }

  /** Sign in with email and password and keep the session cookie. */
  async signIn(email: string, password: string): Promise<{ user: SessionUser }> {
    const body = await this.#auth("/api/auth/sign-in/email", { email, password });
    return { user: (body as { user: SessionUser }).user };
  }

  /** Current session, or null when signed out. */
  async getSession(): Promise<{ user: SessionUser; session: Record<string, unknown> } | null> {
    const { body } = await this.#request(this.#origin + "/api/auth/get-session", { method: "GET" });
    if (body === null) return null;
    if (!record(body) || !record(body.user) || !record(body.session)) {
      throw new IncommonError("invalid_response");
    }
    return body as { user: SessionUser; session: Record<string, unknown> };
  }

  /** Sign out and forget the stored cookie. */
  async signOut(): Promise<void> {
    await this.#auth("/api/auth/sign-out", {});
    this.#cookie = undefined;
  }

  async #auth(path: string, payload: Record<string, unknown>): Promise<unknown> {
    const { body, status } = await this.#request(
      this.#origin + path, { method: "POST", body: JSON.stringify(payload) }, undefined, true);
    if (status >= 400) throw authError(body, status, undefined);
    return body;
  }

  /* --------------------- branch-feature helpers --------------------- */

  /** The signed-in account's handle (null until claimed). */
  myUsername(): Promise<{ id: string; username: string | null }> {
    return this.call("user.myUsername");
  }

  /**
   * Claim the first username for a legacy/federated account. Reserved
   * and taken names reject with username_reserved / username_taken.
   */
  claimUsername(expectedUserId: string, username: string): Promise<{ id: string; username: string }> {
    return this.call("user.claimMyUsername", { expectedUserId, username });
  }

  /**
   * Queue cleanup of an abandoned upload owned by the session user.
   * Foreign keys answer not_found; objects still referenced by content
   * are kept by the worker's reference check. Idempotent.
   */
  deleteUpload(key: string): Promise<{ queued: true }> {
    return this.call("upload.deleteUpload", { key });
  }

  /** Delete a Space you own; its chats survive detached. Confirmation is the exact Space name. */
  deleteSpace(spaceId: string, confirmation: string): Promise<unknown> {
    return this.call("extras.deleteSpace", { spaceId, confirmation });
  }

  /**
   * Read a conversation's avatar (avatarOnly) or avatar+banner.
   * Membership is rechecked server-side on every read.
   */
  readConversationImages(input: {
    viewerId: string; conversationId: string; avatarOnly?: true;
  }): Promise<unknown> {
    return this.call("chat.readConversationImages", input);
  }

  /* ----------------------------- uploads ----------------------------- */

  /** Presigned PUT ticket for one upload; see uploadMedia for the full flow. */
  createPresignedUpload(input: {
    contentType: string; size: number; purpose: UploadPurpose; sha256?: string;
  }): Promise<PresignedUpload> {
    return this.call("upload.createPresignedUpload", input);
  }

  /**
   * Presign + PUT the bytes straight to storage. Returns the key and
   * public URL to attach to a post/story/profile; if the draft is
   * abandoned instead, pass the key to deleteUpload.
   */
  async uploadMedia(input: {
    purpose: UploadPurpose;
    contentType: string;
    body: Uint8Array | Blob;
    sha256?: string;
  }): Promise<{ key: string; publicUrl: string }> {
    const size = input.body instanceof Blob ? input.body.size : input.body.byteLength;
    const ticket = await this.createPresignedUpload({
      contentType: input.contentType, size, purpose: input.purpose, sha256: input.sha256,
    });
    // Never PUT bytes to an unvalidated server-supplied URL.
    const uploadUrl = validateUploadUrl(ticket?.uploadUrl, this.#storageHosts);
    const signal = AbortSignal.timeout(this.#timeout);
    let response: Response;
    try {
      response = await fetch(uploadUrl, {
        method: "PUT",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal,
        headers: {
          "Content-Type": input.contentType,
          // Signed into the presigned URL: private (chat) objects are
          // private/no-store, public ones immutable.
          "Cache-Control":
            ticket.cacheControl ??
            (input.purpose === "chat"
              ? "private, no-store"
              : "public, max-age=31536000, immutable"),
        },
        body: input.body as BodyInit,
      });
    } catch {
      throw new IncommonError(signal.aborted ? "timeout" : "network_error");
    }
    if (!response.ok) throw new IncommonError("http_error", response.status);
    return { key: ticket.key, publicUrl: ticket.publicUrl };
  }

  /* ----------------------------- realtime ---------------------------- */

  /**
   * Server-sent realtime events (messages, typing, reactions, calls…)
   * for the signed-in user. Yields parsed events until the signal
   * aborts or the server closes the stream; heartbeats are skipped.
   * No automatic reconnect — call again to resubscribe.
   */
  async *events(options: { signal?: AbortSignal } = {}): AsyncGenerator<RealtimeEvent> {
    let response: Response;
    try {
      response = await fetch(this.#origin + "/api/events", {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal: options.signal,
        headers: {
          Accept: "text/event-stream",
          ...(this.#cookie ? { Cookie: this.#cookie } : {}),
        },
      });
    } catch {
      throw new IncommonError(options.signal?.aborted ? "timeout" : "network_error");
    }
    if (!response.ok || !response.body) {
      throw new IncommonError(
        response.status === 401 ? "unauthorized" : "http_error", response.status);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf("\n\n");
          const data = frame.split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("\n");
          if (!data) continue; // heartbeat / comment frame
          try {
            const event = JSON.parse(data) as RealtimeEvent;
            if (event && typeof event.type === "string") yield event;
          } catch {
            // A malformed frame must not kill the stream.
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  /* ----------------------------- transport --------------------------- */

  async #request(
    url: string,
    init: { method: string; body?: string },
    procedure?: string,
    auth = false,
  ): Promise<{ body: unknown; status: number }> {
    const signal = AbortSignal.timeout(this.#timeout);
    let response: Response;
    try {
      response = await fetch(url, {
        method: init.method,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal,
        headers: {
          Accept: "application/json",
          ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(this.#cookie ? { Cookie: this.#cookie } : {}),
        },
        body: init.body,
      });
    } catch {
      throw new IncommonError(signal.aborted ? "timeout" : "network_error",
        undefined, undefined, { procedure });
    }
    this.#captureCookie(response);
    const retry = retryAfterSeconds(response.headers);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      if (signal.aborted) throw new IncommonError("timeout", response.status, retry, { procedure });
      if (response.ok) throw new IncommonError("invalid_response", response.status, retry, { procedure });
    }
    if (!response.ok && !auth) throw trpcError(body, response.status, retry, procedure ?? "");
    return { body, status: response.status };
  }

  #captureCookie(response: Response): void {
    const setCookies = typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie() : [];
    if (!setCookies.length) return;
    const jar = new Map<string, string>();
    for (const part of (this.#cookie ?? "").split(";")) {
      const [name, ...rest] = part.trim().split("=");
      if (name) jar.set(name, rest.join("="));
    }
    for (const header of setCookies) {
      const [pair] = header.split(";");
      const [name, ...rest] = (pair ?? "").trim().split("=");
      if (!name) continue;
      const value = rest.join("=");
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    this.#cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ") || undefined;
  }
}
