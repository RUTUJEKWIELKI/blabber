// Load a plain .env into process.env first (never overrides existing
// values). Varlock (via ./env.server) still validates its own schema;
// dotenv only supplements process.env, e.g. the optional S3_* upload
// config that @blabber/api reads directly. See docs/uploads.md.
import "dotenv/config";

import { nativeMlsDevicePilotOrigin, registerNativeMlsDevicePilot } from "./native-mls-device";
import { nativeMlsHistoryArchivePilotEnabled, registerNativeMlsHistoryArchive } from "./native-mls-history-archive";
import { registerNativeMlsDmPilot } from "./native-mls-dm";
import { nativeMlsDmV2PilotEnabled, registerNativeMlsDmV2Pilot } from "./native-mls-dm-v2";
import { createProductionNativeMediaStore } from "./native-mls-production-files";
import { registerNativeMlsProductionMedia, nativeMlsMediaV2Store, nativeMlsMediaV3Store, registerNativeMlsMediaV2, registerNativeMlsMediaV3 } from "./native-mls-media";
import { nativeMlsWide16PilotEnabled, nativeMlsDmV3PilotEnabled, nativeMlsCutoverPilotEnabled, registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";
import { nativeMlsProductionPilotOrigin, nativeMlsProductionDmOrigin } from "./native-mls-production";
import { registerNativeMlsProductionGroupLifecycle } from "./native-mls-production-group-lifecycle";
import { registerNativeMlsProductionLifecycle } from "./native-mls-production-lifecycle";
import { parseOrigins } from "@blabber/auth";
import { fastifyTrustProxy, resolveClientIp } from "@blabber/api/lib/client-ip";
import { isPublicInvitePreviewCurrent, readInvitePreviewMetadata, readPublicInvitePreview } from "@blabber/api/lib/public-invite-preview";
import { safeErrorSummary } from "@blabber/api/lib/error-sanitize";
import { closeSharedRedisClient, createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { TRPC_BATCH_MAX, trpcBatchSize } from "@blabber/api/lib/trpc-batch";
import { closeRealtimeRedis } from "@blabber/api/lib/realtime";
import { recordNativeEncryptionRuntime } from "@blabber/api/lib/native-encryption-health";
import { appRouter, type AppRouter } from "@blabber/api/routers/index";
import fastifyCors from "@fastify/cors";
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from "@trpc/server/adapters/fastify";
import { fromNodeHeaders } from "better-auth/node";
import Fastify from "fastify";

import { registerBotRoutes } from "./bots";
import { createInboxRelay, inboxWebOrigin } from "./secure-inbox-relay";
import { registerSecureInbox } from "./secure-inbox";
import { createSendUpstream, registerSecureSendBridge } from "./secure-send-bridge";
import { registerBotInbox } from "./bot-inbox";
import { registerBotOAuthRoutes } from "./bot-oauth";
import { registerBotTokenExposureRoute } from "./bot-token-exposure";
import { createContext } from "./context";
import { registerEmbedRoutes } from "./embed";
import { authOrigin, ENV, webOrigins, nativeMlsPreviewAdmission } from "./env.server";
import { negotiateLanguage, translateServer } from "./i18n";
import { registerIdentityManagement } from "./identity-management";
import { authRequestHeaders, copyAuthResponseHeaders, registerIdentityTransport } from "./identity-transport";
import { registerInvitePreviewRoutes } from "./invite-preview";
import { knownProcedurePath, loggablePath, logTrpcError, registerMaintenance, registerPrivateNotFoundHandler, replyAlreadySent } from "./maintenance";
import { registerOrdinaryAuthTransport } from "./ordinary-auth-transport";
import { registerPlatformRoutes } from "./platform";
import { registerRealtimeRoutes } from "./realtime";
import { auth, authGuard, db, prepareBetaSignup, proxyTrust, releaseBetaSignup } from "./services";
import { startWorker } from "./worker";

// CORS_ORIGIN may hold several comma-separated origins. Outside
// production, any localhost/127.0.0.1 origin is also allowed so the
// dev web app works whatever port Vite picks (3001 by default).
const configuredOrigins = parseOrigins(webOrigins);

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const normalized = origin.replace(/\/$/, "");
  if (configuredOrigins.includes(normalized) || normalized === new URL(authOrigin).origin) return true;
  if (ENV.NODE_ENV === "production") return false;
  try {
    const url = new URL(normalized);
    return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

const baseCorsConfig = {
  origin: (origin: string | undefined, callback: (error: Error | null, allow: boolean) => void) => {
    callback(null, isAllowedOrigin(origin));
  },
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "X-Identity-Consent", "X-Incommon-Native-Media-Proof"],
  credentials: true,
  maxAge: 86400,
};

const fastify = Fastify({
  // Declared proxy topology only (TRUSTED_PROXIES / TRUST_PROXY_HOPS,
  // services.ts): req.ip then matches the client-ip resolver used for
  // tRPC limits and the auth header rewrite below. Undeclared = false,
  // so a client-supplied X-Forwarded-For is never trusted.
  trustProxy: fastifyTrustProxy(proxyTrust),
  // Explicit cap (Fastify's default): the largest legitimate bodies
  // are batched tRPC inputs; media goes through presigned uploads.
  bodyLimit: 1_048_576,
  logger: {
    serializers: {
      req(request) {
        return { method: request.method, url: loggablePath(request.url, request.routeOptions?.url) };
      },
    },
  },
  // tRPC batches procedure names into the URL path
  // (/trpc/a.b,c.d,e.f?batch=1), which exceeds Fastify's default
  // 100-char param limit and returns 414 without CORS headers.
  routerOptions: { maxParamLength: 8192 },
});

fastify.register(fastifyCors, baseCorsConfig);
registerPrivateNotFoundHandler(fastify);

// Maintenance mode (feature flag) + ErrorLog capture. See docs/admin.md.
registerMaintenance(fastify, db as never);

const botOAuthEnabled = process.env.BOT_OAUTH_ENABLED === "true";

const secureInboxRelay = createInboxRelay(process.env);
const conversationCutover=process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED==="true";
if(conversationCutover && !secureInboxRelay) throw new Error("CONVERSATION_CUTOVER_REQUIRES_BOUND_RELAY");
if(conversationCutover) registerSecureSendBridge(fastify,{
  db,upstream:createSendUpstream(process.env),webOrigin:inboxWebOrigin(configuredOrigins,process.env),
  serverName:process.env.E2EE_MATRIX_SERVER_NAME!,
});
if (secureInboxRelay) registerSecureInbox(fastify, {
  db, relay: secureInboxRelay, conversationCutover, origins: [inboxWebOrigin(configuredOrigins, process.env)],
  session: async req => {
    const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
    return current ? { userId: current.user.id, sessionId: current.session.id, sessionCreatedAt: current.session.createdAt } : null;
  },
});

// Device registration is a separate, non-production-only candidate namespace.
const nativeDeviceOrigin = nativeMlsDevicePilotOrigin(process.env, configuredOrigins, nativeMlsPreviewAdmission);
if (nativeDeviceOrigin) registerNativeMlsDevicePilot(fastify, {
  db, origin: nativeDeviceOrigin,
  session: async req => {
    const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
    return current ? { userId: current.user.id, sessionId: current.session.id } : null;
  },
});

if (nativeDeviceOrigin && !nativeMlsPreviewAdmission && process.env.E2EE_NATIVE_MLS_DM_PILOT === "true") registerNativeMlsDmPilot(fastify, {
  db, origin: nativeDeviceOrigin,
  session: async req => {
    const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
    return current ? { userId: current.user.id, sessionId: current.session.id } : null;
  },
});

const mediaStorageV2=nativeMlsMediaV2Store(process.env,nativeDeviceOrigin);
const mediaStorageV3=nativeMlsMediaV3Store(process.env,nativeDeviceOrigin);
if (nativeDeviceOrigin && !nativeMlsPreviewAdmission && nativeMlsDmV2PilotEnabled(process.env, nativeDeviceOrigin)) {
  const nativeOptions={db,origin:nativeDeviceOrigin,
    session: async (req: import("fastify").FastifyRequest) => {
      const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
      return current ? { userId: current.user.id, sessionId: current.session.id } : null;
    }};
  registerNativeMlsDmV2Pilot(fastify,{...nativeOptions,mediaEnabled:!!mediaStorageV2});
  if(mediaStorageV2) registerNativeMlsMediaV2(fastify,{...nativeOptions,storage:mediaStorageV2,reap:process.env.WORKER_DISABLED!=="true"});
}

if (nativeDeviceOrigin && nativeMlsHistoryArchivePilotEnabled(process.env, nativeDeviceOrigin)) registerNativeMlsHistoryArchive(fastify, {
  db, origin: nativeDeviceOrigin,
  session: async req => {
    const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
    return current ? { userId: current.user.id, sessionId: current.session.id } : null;
  },
});

if (nativeDeviceOrigin && nativeMlsDmV3PilotEnabled(process.env, nativeDeviceOrigin, nativeMlsPreviewAdmission)) {
  const nativeOptions={db,origin:nativeDeviceOrigin,wide16Enabled:nativeMlsWide16PilotEnabled(process.env,nativeDeviceOrigin),
    session: async (req:import("fastify").FastifyRequest) => {
      const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
      return current ? { userId: current.user.id, sessionId: current.session.id } : null;
    }};
  registerNativeMlsDmV3Pilot(fastify,{...nativeOptions,mediaEnabled:!!mediaStorageV3,cutoverEnabled:nativeMlsCutoverPilotEnabled(process.env,nativeDeviceOrigin)});
  if(mediaStorageV3)registerNativeMlsMediaV3(fastify,{...nativeOptions,storage:mediaStorageV3,reap:!mediaStorageV2&&process.env.WORKER_DISABLED!=="true"});
}

// Separate opt-in hosted text candidate. Do not broaden the local/preview
// origin or share their alternate route admission. Production intentionally
// exposes only device proof + V3 text with live one-room DB authorization,
// never V1/V2, media/history, plaintext closure or global policy activation.
const productionTextOrigin = nativeMlsProductionPilotOrigin(process.env, configuredOrigins, authOrigin);
if (productionTextOrigin) {
  const nativeOptions = { db, origin: productionTextOrigin, productionTextOnly: true,
    session: async (req: import("fastify").FastifyRequest) => {
      const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
      return current ? { userId: current.user.id, sessionId: current.session.id } : null;
    },
  };
  registerNativeMlsDevicePilot(fastify, nativeOptions);
  registerNativeMlsDmV3Pilot(fastify, nativeOptions);
}

// Keep route mount separate from new-enrollment policy. Stopping enrollment
// must not strand existing protected DMs or reopen server-readable writes.
const productionDmOrigin = nativeMlsProductionDmOrigin(process.env, configuredOrigins, authOrigin);
const productionMediaStorage=productionDmOrigin&&process.env.E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT==="true"?createProductionNativeMediaStore(db):undefined;
const productionGroupLifecycle=Boolean(productionDmOrigin&&process.env.E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT==="true");
if (productionDmOrigin) {
  const nativeOptions = { db, origin:productionDmOrigin, productionDmLifecycle:true, productionGroupLifecycle,
    session: async (req:import("fastify").FastifyRequest) => {
      const current=await auth.api.getSession({headers:fromNodeHeaders(req.headers),query:{disableCookieCache:true}});
      return current?{userId:current.user.id,sessionId:current.session.id}:null;
    },
  };
  registerNativeMlsProductionLifecycle(fastify,nativeOptions);
  if(productionGroupLifecycle)registerNativeMlsProductionGroupLifecycle(fastify,nativeOptions);
  registerNativeMlsDevicePilot(fastify,nativeOptions);
  registerNativeMlsDmV3Pilot(fastify,{...nativeOptions,cutoverEnabled:true,productionMediaEnabled:!!productionMediaStorage});
  if(productionMediaStorage)registerNativeMlsProductionMedia(fastify,{...nativeOptions,storage:productionMediaStorage,productionGroupLifecycle});
}

// Diagnostic receipt only, recorded after the actual route registrations.
recordNativeEncryptionRuntime({ dm: Boolean(productionDmOrigin), group: productionGroupLifecycle, files: Boolean(productionMediaStorage) });

registerBotInbox(fastify, db);
registerBotTokenExposureRoute(fastify, { db, secret: process.env.BOT_TOKEN_EXPOSURE_RELAY_SECRET });

registerBotRoutes(fastify, {
  db,
  webOrigins: configuredOrigins,
  allowOAuth: botOAuthEnabled,
  sessionInfo: async (req) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    return session
      ? {
          userId: session.user.id,
          sessionId: session.session.id,
          sessionCreatedAt: session.session.createdAt,
        }
      : null;
  },
});

if (botOAuthEnabled) {
  registerBotOAuthRoutes(fastify, {
    db,
    webOrigins: configuredOrigins,
    apiOrigin: new URL(authOrigin).origin,
    allowLocalRedirects: ENV.NODE_ENV !== "production",
    session: async (req) => {
      const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      return current
        ? {
            userId: current.user.id,
            sessionId: current.session.id,
            sessionCreatedAt: current.session.createdAt,
          }
        : null;
    },
  });
}

// Identity grants have their own management boundary; they are not Bot API grants.
const identityEnabled = process.env.INCOMMON_IDENTITY_ENABLED === "true";
const publicAuthOrigin = new URL(authOrigin).origin;
const identityBudget = createSharedRateLimiter({ name: "identity-protocol", limit: 180, windowMs: 60_000 });
registerIdentityTransport(fastify, {
  enabled: identityEnabled, apiOrigin: publicAuthOrigin, webOrigins: configuredOrigins,
  handler: request => auth.handler(request),
  clientIp: request => resolveClientIp({
    remoteAddress: request.raw.socket.remoteAddress, forwardedFor: request.headers["x-forwarded-for"], trust: proxyTrust,
  }),
  allow: ip => identityBudget.allow(ip),
});
registerIdentityManagement(fastify, {
  db, config: {
    enabled: identityEnabled, secret: ENV.BETTER_AUTH_SECRET, apiOrigin: publicAuthOrigin,
    webOrigins: configuredOrigins, allowLocalRedirects: ENV.NODE_ENV !== "production",
  },
  session: async req => {
    const s = await auth.api.getSession({ headers: fromNodeHeaders(req.headers), query: { disableCookieCache: true } });
    return s ? { id: s.session.id, userId: s.user.id, name: s.user.name } : null;
  },
});

registerOrdinaryAuthTransport(fastify, { trust: proxyTrust }, async (request, reply) => {
  let betaReservationId: string | undefined;
  try {
    const url = new URL(publicAuthOrigin + request.url);
    const clientIp = resolveClientIp({
      remoteAddress: request.raw.socket.remoteAddress,
      forwardedFor: request.headers["x-forwarded-for"],
      trust: proxyTrust,
    });
    const headers = authRequestHeaders(request, clientIp);
    // Closed beta gate (Etap Beta 7): email sign-up may carry a
    // betaInviteCode. Validate + park the approval before Better Auth
    // creates the user, and never forward the code field itself.
    let body = request.body as Record<string, unknown> | undefined;
    if (
      request.method === "POST" &&
      url.pathname.endsWith("/sign-up/email") &&
      body &&
      typeof body === "object"
    ) {
      const { betaInviteCode, ...rest } = body;
      const prepared = await prepareBetaSignup(
        typeof rest.email === "string" ? rest.email : "",
        typeof betaInviteCode === "string" ? betaInviteCode : null,
      );
      if (!prepared.ok) {
        return reply.status(403).send({
          message: "BETA_INVITE_REQUIRED",
          code: "BETA_INVITE_REQUIRED",
          inviteState: prepared.state,
        });
      }
      betaReservationId = prepared.reservationId;
      body = rest;
    }
    // Per-account auth limits (lib/auth-limits): sign-in backoff is
    // checked before the password is verified and recorded from the
    // outcome below; reset/verification mail over the cap is dropped
    // silently with the same generic success Better Auth returns,
    // so the response never reveals whether the address exists.
    const authEmail = body && typeof body.email === "string" ? body.email : "";
    const isSignIn = request.method === "POST" && url.pathname.endsWith("/sign-in/email");
    if (isSignIn) {
      const check = await authGuard.checkSignIn(authEmail, clientIp);
      if (!check.allowed) {
        return reply
          .header("Retry-After", String(check.retryAfterSeconds))
          .header("X-Retry-After", String(check.retryAfterSeconds))
          .status(429)
          .send({
            message: "Too many requests. Please try again later.",
            code: "RATE_LIMITED",
          });
      }
    }
    if (request.method === "POST" &&
        (url.pathname.endsWith("/request-password-reset") ||
         url.pathname.endsWith("/forget-password"))) {
      if (!(await authGuard.allowPasswordResetMail(authEmail, clientIp))) {
        return reply.status(200).send({
          status: true,
          message: "If this email exists in our system, check your email for the reset link",
        });
      }
    }
    if (request.method === "POST" && url.pathname.endsWith("/send-verification-email")) {
      if (!(await authGuard.allowVerificationMail(authEmail, clientIp))) {
        return reply.status(200).send({ status: true });
      }
    }
    const req = new Request(url.toString(), {
      method: request.method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    const response = await auth.handler(req);
    if (isSignIn && response.status === 401) {
      await authGuard.recordSignIn(authEmail, clientIp, false);
    } else if (isSignIn && response.status === 200) {
      await authGuard.recordSignIn(authEmail, clientIp, true);
    }
    if (betaReservationId && response.status >= 400) {
      // Sign-up did not create the account: return the claimed use
      // immediately instead of waiting for the reservation TTL.
      await releaseBetaSignup(betaReservationId);
    }
    reply.status(response.status);
    copyAuthResponseHeaders(response.headers, reply);
    reply.send(response.body ? await response.text() : null);
  } catch {
    await releaseBetaSignup(betaReservationId);
    fastify.log.error({ event: "AUTH_REQUEST_FAILED" });
    // send() above may have thrown after the response went out;
    // a second send would only add ERR_HTTP_HEADERS_SENT noise.
    if (replyAlreadySent(reply)) return;
    reply.status(500).send({
      error: translateServer(
        negotiateLanguage({ acceptLanguage: request.headers["accept-language"] }),
        "errorAuthInternal",
      ),
      code: "AUTH_FAILURE",
    });
  }
});

fastify.addHook("onRequest", async (request, reply) => {
  const path = request.url.split("?", 1)[0]!;
  if (path !== "/trpc" && !path.startsWith("/trpc/")) return;
  // Batch cap (lib/trpc-batch): the web client splits at the same
  // maxItems, so only hand-crafted amplification batches hit this.
  let decodedPath = path;
  try { decodedPath = decodeURIComponent(path); } catch { /* malformed escapes: count raw */ }
  if (trpcBatchSize(decodedPath) > TRPC_BATCH_MAX) {
    return reply.code(413).send({ error: "batch_too_large", max: TRPC_BATCH_MAX });
  }
  // tRPC includes authenticated reads and one-time credential responses.
  reply.header("Cache-Control", "private, no-store");
  // Non-browser clients may omit Origin. Browser-supplied origins are
  // checked server-side, not only in the CORS response header.
  if (request.method === "POST" && !isAllowedOrigin(request.headers.origin)) {
    return reply.code(403).send({ error: "invalid_origin" });
  }
});

fastify.register(fastifyTRPCPlugin, {
  prefix: "/trpc",
  trpcOptions: {
    router: appRouter,
    createContext,
    onError({ path: requestedPath, error }) {
      const path = knownProcedurePath(appRouter._def.procedures, requestedPath);
      if (path && (/^(?:chat\.|botChat\.|botAccount\.|beta\.community\.|feedPreferences\.|groupInvitations\.|communityGames\.|communityGameReports\.)/.test(path) ||
        path === "post.create" || path === "post.readReplyImage" ||
        path === "social.replyStory" || path === "social.reactStory" ||
        path === "etap1.addChannelComment" ||
        path === "account.groupInvitePreference" || path === "account.setGroupInvitePreference")) {
        // Never log private payloads, invite codes, credentials or decoder exceptions.
        fastify.log.warn({ event: "PRIVATE_PROCEDURE_ERROR", code: error.code });
        return;
      }
      // Class/code only: full errors echo user values and credentials.
      // The sanitized detail goes to ErrorLog via logTrpcError.
      console.error(`Error in tRPC handler on path '${path}':`, safeErrorSummary(error));
      logTrpcError(db as never, path, error);
    },
  } satisfies FastifyTRPCPluginOptions<AppRouter>["trpcOptions"],
});

const invitePreviewBudget = createSharedRateLimiter({ name: "public-invite-preview", limit: 90, windowMs: 60_000 });
registerInvitePreviewRoutes(fastify, configuredOrigins[0]!, {
  metadata: (token) => readInvitePreviewMetadata(db, token),
  artwork: (publicId) => readPublicInvitePreview(db, publicId),
  current: (publicId, name) => isPublicInvitePreviewCurrent(db, publicId, name),
  allow: invitePreviewBudget.allow,
});

// Public share/embed surfaces (Discord/Facebook/X crawlers, oEmbed, iframes).
// CORS_ORIGIN is the web origin, BETTER_AUTH_URL is this server's public origin.
const publicEmbedBudget = createSharedRateLimiter({ name: "public-rich-embed", limit: 120, windowMs: 60_000 });
registerEmbedRoutes(fastify as never, {
  allow: publicEmbedBudget.allow,
  db: db as never,
  webOrigin: configuredOrigins[0]!, // parseOrigins guarantees non-empty
  serverOrigin: authOrigin,
});

// Public platform surfaces: link preview, sitemap/robots, RSS/JSON feeds,
// explore/tag share pages, health. Same origins as the embed routes.
registerPlatformRoutes(fastify as never, {
  db: db as never,
  webOrigin: configuredOrigins[0]!, // parseOrigins guarantees non-empty
  serverOrigin: authOrigin,
});

// Chat realtime stream (SSE, session-cookie auth).
const realtime = registerRealtimeRoutes(fastify, async (request) => {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers), query: { disableCookieCache: true } });
  return session?.user.id ?? null;
});

fastify.get("/", async () => {
  return "OK";
});

// Etap 1 background worker: scheduled publication, cleanup, job queue
// (push/s3-delete). Multi-instance safe; WORKER_DISABLED=true opts out.
const worker = startWorker(db as never);

/**
 * Graceful shutdown (RC1): stop accepting requests, end SSE streams
 * (hijacked sockets block fastify.close), let the active worker tick
 * finish within the budget, then close Redis and the DB pool. A second
 * signal forces exit. Jobs still running past the budget keep their DB
 * lease and are reclaimed by another instance — never double-run.
 */
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    console.error(`[shutdown] second ${signal}, forcing exit`);
    process.exit(1);
  }
  shuttingDown = true;
  const budgetMs = Number(process.env.SHUTDOWN_TIMEOUT_MS) > 0
    ? Number(process.env.SHUTDOWN_TIMEOUT_MS)
    : 20_000;
  console.log(`[shutdown] ${signal}: draining (budget ${budgetMs}ms)`);
  const force = setTimeout(() => {
    console.error("[shutdown] budget exceeded, forcing exit");
    process.exit(1);
  }, budgetMs + 5_000);
  force.unref?.();
  try {
    realtime.closeAll();
    await Promise.race([
      fastify.close(),
      new Promise((resolve) => setTimeout(resolve, budgetMs).unref?.()),
    ]);
    await worker.stop(budgetMs);
    await closeRealtimeRedis().catch(() => undefined);
    await closeSharedRedisClient().catch(() => undefined);
    await (db as { $disconnect?: () => Promise<void> }).$disconnect?.().catch(() => undefined);
    console.log("[shutdown] clean");
    process.exit(0);
  } catch (error) {
    console.error("[shutdown] failed", safeErrorSummary(error));
    process.exit(1);
  }
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => void shutdown(signal));
}

const port = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 3000;
const host = ENV.SERVER_LISTEN_SCOPE === "local" ? "127.0.0.1" : "0.0.0.0";
fastify.listen({ port, host }, (err) => {
  if (err) {
    fastify.log.error(err);
    process.exit(1);
  }
  console.log(`Server running on port ${port}`);
});
