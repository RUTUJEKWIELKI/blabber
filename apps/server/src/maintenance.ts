import { STATUS_CODES } from "node:http";
import type { FastifyInstance } from "fastify";

import {
  FlagCache,
  MAINTENANCE_FLAG_KEY,
  shouldBlockForMaintenance,
  writeErrorLog,
} from "@blabber/api/lib/admin";

/**
 * Maintenance mode + error capture (Etap 6, docs/admin.md).
 *
 * When the "maintenance" feature flag is on, every request gets 503
 * except /health, /api/auth/* and the admin tRPC namespace (see
 * maintenanceAllowsPath in @blabber/api/lib/admin for why auth stays up).
 * The flag is cached for 10s per instance and reads fail OPEN: before
 * the admin migration runs there is no feature_flag table, and the API
 * must keep serving.
 *
 * Also installs the Fastify error handler that records 5xx errors into
 * ErrorLog for the admin panel, preserving Fastify's default response
 * shape ({ statusCode, error, message }).
 */

type MaintenanceDb = {
  featureFlag: {
    findUnique: (args: unknown) => Promise<{ enabled: boolean; value: unknown } | null>;
  };
  errorLog: { create: (args: unknown) => Promise<unknown> };
};

const maintenanceCache = new FlagCache(10_000);

/** Test hook: the flag cache is module-level, so tests must reset it. */
export function resetMaintenanceCacheForTests(): void {
  maintenanceCache.invalidate();
}

/**
 * True once a response is on the wire. Sending again after that throws
 * ERR_HTTP_HEADERS_SENT / "Reply was already sent" and turns an
 * already-answered request into a 500 — e.g. when a handler throws
 * *during* reply.send() (varlock's leak scanner does exactly that when
 * a body contains a sensitive env value) and Fastify then routes the
 * error here. The first response wins; never send a second one.
 */
export function replyAlreadySent(reply: any): boolean {
  return Boolean(reply?.sent || reply?.raw?.headersSent || reply?.raw?.writableEnded);
}

/** Log registered route shapes, not URL parameters, unknown paths or query strings. */
export function loggablePath(raw: string | undefined, route?: string) {
  if (/^\/api\/auth(?:[/?]|$)/.test(raw ?? "")) return "/api/auth/*";
  return route ?? "<unmatched>";
}

/** A tRPC lookup can fail before the caller-supplied path resolves to a procedure. */
export function knownProcedurePath(procedures: object, path: string | undefined) {
  return path && Object.hasOwn(procedures, path) ? path : undefined;
}

export function registerPrivateNotFoundHandler(app: FastifyInstance) {
  // Fastify's default 404 separately logs the *raw* URL, bypassing the req
  // serializer. Preserve the standard JSON shape, but do not reflect the URL.
  app.setNotFoundHandler((_request, reply) => reply
    .header("Cache-Control", "no-store")
    .status(404)
    .send({ statusCode: 404, error: STATUS_CODES[404], message: STATUS_CODES[404] }));
}

export function registerMaintenance(fastify: any, db: MaintenanceDb): void {
  fastify.addHook("onRequest", async (request: any, reply: any) => {
    // Invitation cards are static guest-safe HTML, not database operations.
    if (request.routeOptions?.config?.invitePreview === true) return;
    const pathname = String(request.url ?? "/").split("?")[0] ?? "/";
    const flag = await maintenanceCache.get(MAINTENANCE_FLAG_KEY, async (key) => {
      const row = await db.featureFlag.findUnique({ where: { key } });
      return row ? { enabled: row.enabled, value: row.value ?? null } : null;
    });
    if (!shouldBlockForMaintenance(pathname, flag.enabled)) return;
    if (replyAlreadySent(reply)) return;
    const value = flag.value as { message?: unknown } | null;
    const message = typeof value?.message === "string" ? value.message : null;
    reply
      .status(503)
      .header("retry-after", "300")
      .send({ error: "maintenance", message });
  });

  fastify.setErrorHandler((error: any, request: any, reply: any) => {
    const statusCode =
      typeof error?.statusCode === "number" && error.statusCode >= 400 ? error.statusCode : 500;
    const path = loggablePath(request.url, request.routeOptions?.url);
    if (path === "/api/auth/*") {
      if (statusCode >= 500) {
        const eventCode = "auth_request_failed";
        void writeErrorLog(db, { source: "http", path, message: eventCode });
      }
      if (!replyAlreadySent(reply)) {
        reply.header("Cache-Control", "no-store").status(statusCode).send({
          error: statusCode >= 500 ? "server_error" : "invalid_request",
        });
      }
      return;
    }
    // OAuth query/form fields must not land in error messages or persisted stacks.
    const isBotOAuth = path === "/api/oauth" || path?.startsWith("/api/oauth/");
    // Never persist database exception details, bearer values or owner IDs
    // for the Bot API. A missing migration is not an empty credential list.
    if (statusCode >= 500 && path?.startsWith("/api/bots/v1/")) {
      const setup = error?.code === "P2021" || error?.code === "P2022";
      const code = setup ? "bot_setup_required" : "bot_request_failed";
      const route = request.routeOptions?.url ?? "/api/bots/v1";
      void writeErrorLog(db, { source: "http", path: route, message: code });
      request.log?.error({ route, method: request.method, code }, code);
      if (replyAlreadySent(reply)) return;
      const status = setup ? 503 : statusCode;
      reply.header("Cache-Control", "private, no-store").status(status).send({
        statusCode: status,
        error: code,
        message: code,
      });
      return;
    }
    if (statusCode >= 500) {
      void writeErrorLog(db, {
        source: "http",
        message: isBotOAuth ? "bot_oauth_request_failed" : String(error?.message ?? error),
        stack: !isBotOAuth && typeof error?.stack === "string" ? error.stack : null,
        path,
      });
    }
    // Handler already answered (then threw): the first response stands.
    if (replyAlreadySent(reply)) return;
    // 5xx details stay in ErrorLog; the client only gets the error name.
    if (isBotOAuth) {
      reply.header("Cache-Control", "no-store").status(statusCode).send({
        error: statusCode >= 500 ? "server_error" : "invalid_request",
      });
      return;
    }
    reply.status(statusCode).send({
      statusCode,
      error: error?.name ?? "Error",
      message: statusCode >= 500 ? (error?.name ?? "Error") : String(error?.message ?? error),
    });
  });
}

/** tRPC onError hook body: record unexpected procedure errors. */
export function logTrpcError(db: MaintenanceDb, path: string | undefined, error: unknown): void {
  const err = error as { code?: string; message?: string; stack?: string; cause?: unknown };
  // Client errors (auth, validation, not found) are not server faults.
  if (err?.code && err.code !== "INTERNAL_SERVER_ERROR") return;
  const cause = err?.cause as { message?: string; stack?: string } | undefined;
  void writeErrorLog(db, {
    source: "trpc",
    message: String(cause?.message ?? err?.message ?? error),
    stack: cause?.stack ?? err?.stack ?? null,
    path: path ?? null,
  });
}
