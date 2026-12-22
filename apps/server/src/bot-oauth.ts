import { createHash, randomBytes } from "node:crypto";

import { hashBotToken, issueBotToken } from "@blabber/api/lib/bot-token";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { stepUpState } from "@blabber/api/lib/step-up";
import { violatesContentPolicy } from "@blabber/auth/content-policy";
import type { Database } from "@blabber/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { negotiateLanguage, translateServer, type ServerMessageKey, type SupportedLanguage } from "./i18n";

type Session = {
  userId: string;
  sessionId: string;
  sessionCreatedAt: Date | string | null;
};
type OAuthOptions = {
  db: Database;
  apiOrigin: string;
  webOrigins: readonly string[];
  session: (request: FastifyRequest) => Promise<Session | null>;
  allowLocalRedirects?: boolean;
  redis?: null;
};

const clientId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const appFields = { id: true, name: true, redirectUri: true, createdAt: true } as const;
const approval = z.strictObject({
  request: opaque,
  decision: z.enum(["allow", "deny"]),
});
const authorization = z.strictObject({
  client_id: clientId,
  redirect_uri: z.string().max(2048),
  response_type: z.literal("code"),
  state: z.string().regex(/^[A-Za-z0-9._~-]{16,256}$/),
  scope: z.string().max(32),
  code_challenge_method: z.literal("S256"),
  code_challenge: opaque,
});
const exchange = z.strictObject({
  grant_type: z.literal("authorization_code"),
  client_id: clientId,
  redirect_uri: z.string().max(2048),
  code: opaque,
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
});
const scopes = z.array(z.enum(["posts:read", "posts:write"])).min(1).max(2)
  .refine((value) => new Set(value).size === value.length);

const secret = () => randomBytes(32).toString("base64url");
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const shortExpiry = () => new Date(Date.now() + 5 * 60_000);
const accessSeconds = 3600;
const form = "application/x-www-form-urlencoded";

function validCallback(uri: string, local: boolean) {
  if (/[?#*\\\s\p{Cc}]/u.test(uri)) return false;
  try {
    const url = new URL(uri);
    if (url.href !== uri || url.username || url.password) return false;
    // This origin is also inserted into the consent page's form-action policy.
    if (!/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/i.test(url.hostname)) return false;
    return url.protocol === "https:" || (local && url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

function parsePairs(input: string) {
  const values: Record<string, string> = Object.create(null);
  for (const [key, value] of new URLSearchParams(input)) {
    if (Object.hasOwn(values, key)) return null;
    values[key] = value;
  }
  return values;
}

// Both the app developer and the consenting account must be eligible.
// Recheck in the transaction, not just when rendering the first page.
type Accounts = Pick<Database, "user" | "accountState" | "accountDeletion">;
async function active(db: Accounts, userId: string) {
  const [user, state, deleting] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, isPrivate: true, suspendedUntil: true },
    }),
    db.accountState.findUnique({ where: { userId }, select: { deactivatedAt: true } }),
    db.accountDeletion.findFirst({
      where: { userId, cancelledAt: null, completedAt: null }, select: { id: true },
    }),
  ]);
  if (!user || user.isPrivate || state?.deactivatedAt || deleting ||
      (user.suspendedUntil && user.suspendedUntil > new Date())) return null;
  return user;
}

function fail(reply: FastifyReply, status: number, error: string) {
  if (status === 429) reply.header("Retry-After", "60");
  return reply.code(status).send({ error });
}

function html(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function consentPage(input: {
  language: SupportedLanguage;
  app: { id: string; name: string; redirectUri: string };
  developer: string;
  account: string;
  request: string;
  scopes: string[];
  stepUpRequired: boolean;
}) {
  const { app, account, developer, request, language } = input;
  const copy = (key: ServerMessageKey) => html(translateServer(language, key));
  const permissions = input.scopes.map((scope) => scope === "posts:read"
    ? "<li>" + copy("botOAuth.read") + "</li>"
    : "<li><strong>" + copy("botOAuth.write") + "</strong></li>",
  ).join("");
  return [
    '<!doctype html><html lang="' + html(language) + '"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>" + copy("botOAuth.title") + "</title></head><body><main>",
    "<h1>" + copy("botOAuth.heading") + "</h1>",
    "<p>" + copy("botOAuth.account") + " <bdi>" + html(account) + "</bdi></p>",
    "<p>" + copy("botOAuth.app") + " <strong><bdi>" + html(app.name) + "</bdi></strong></p>",
    "<p>" + copy("botOAuth.developer") + " <bdi>" + html(developer) + "</bdi></p>",
    "<p>" + copy("botOAuth.permissions") + "</p><ul>" + permissions + "</ul>",
    "<p>" + copy("botOAuth.privacy") + "</p>",
    "<p>" + copy("botOAuth.clientId") + " <code>" + html(app.id) + "</code></p>",
    "<p>" + copy("botOAuth.returnTo") + " <bdi><code>" + html(app.redirectUri) + "</code></bdi></p>",
    "<p>" + copy("botOAuth.revoke") + "</p>",
    ...(input.stepUpRequired
      ? ['<p role="alert"><strong>' + copy("botOAuth.stepUp") + "</strong></p>"]
      : []),
    '<form method="post" action="/api/oauth/authorize">',
    '<input type="hidden" name="request" value="' + html(request) + '">',
    '<button type="submit" name="decision" value="deny">' + copy("botOAuth.deny") + '</button> ',
    '<button type="submit" name="decision" value="allow">' + copy("botOAuth.allow") + '</button>',
    "</form></main></body></html>",
  ].join("");
}

/** A restricted OAuth authorization-code profile for registered public clients.
 * Only dedicated, consented Bot API access is issued. No session or refresh token. */
export function registerBotOAuthRoutes(app: FastifyInstance, options: OAuthOptions) {
  const { db, session, webOrigins } = options;
  // Never infer trusted origins from Host or X-Forwarded-*.
  const apiOrigin = new URL(options.apiOrigin).origin;
  const isAllowed = (uri: string) => validCallback(uri, options.allowLocalRedirects === true);
  const registration = z.strictObject({
    name: z.string().trim().min(1).max(64).regex(/^[^\p{Cc}\p{Cf}]+$/u),
    redirectUri: z.string().max(2048).refine(isAllowed),
  });
  const budget = (name: string, limit: number) => createSharedRateLimiter({
    name: "bot-oauth-" + name, limit, windowMs: 60_000, redis: options.redis,
  });
  const traffic = budget("ip", 600);
  const manage = budget("manage", 30);
  const register = budget("register", 5);
  const consent = budget("consent", 30);
  const redeem = budget("redeem-ip", 120);

  // Issuing delegated access is a sensitive action (step-up,
  // @blabber/api lib/step-up): consent on a stale session alone must
  // not mint tokens. Denying never requires confirmation.
  async function confirmed(current: Session): Promise<boolean> {
    const state = await stepUpState({
      user: { id: current.userId },
      session: { id: current.sessionId, createdAt: current.sessionCreatedAt },
    });
    return state.confirmed;
  }

  async function browser(req: FastifyRequest, reply: FastifyReply, management: boolean) {
    const { origin } = req.headers;
    const validOrigin = management ? origin && webOrigins.includes(origin) : origin === apiOrigin;
    if ((req.method !== "GET" || origin !== undefined) && !validOrigin) {
      fail(reply, 403, "invalid_origin");
      return null;
    }
    const current = req.headers.authorization === undefined ? await session(req) : null;
    if (!current?.userId || !current.sessionId) {
      fail(reply, 401, "session_required");
      return null;
    }
    if (!await (management ? manage : consent).allow(current.userId)) {
      fail(reply, 429, "rate_limited");
      return null;
    }
    return current;
  }

  app.register(async (api) => {
    // Limit parsing to this plugin; neither ordinary form endpoints nor
    // JSON requests can accidentally opt into the OAuth token flow.
    if (api.hasContentTypeParser(form)) api.removeContentTypeParser(form);
    api.addContentTypeParser(form, { parseAs: "string" }, (_req, body, done) => {
      done(null, parsePairs(String(body)));
    });
    api.addHook("onRequest", async (req, reply) => {
      reply.header("Cache-Control", "private, no-store")
        .header("Pragma", "no-cache")
        .header("Referrer-Policy", "no-referrer")
        .header("X-Content-Type-Options", "nosniff")
        .header("X-Frame-Options", "DENY");
      if (!await traffic.allow(req.ip)) return fail(reply, 429, "rate_limited");
      if (req.url.includes("?") && !(req.method === "GET" && req.url.startsWith("/api/oauth/authorize?"))) {
        return fail(reply, 400, "invalid_request");
      }
    });
    // Do not return or log parser/ORM messages, which may contain secrets.
    api.setErrorHandler((error: unknown, _req, reply) => {
      if (reply.sent) return;
      if (error && typeof error === "object" && "statusCode" in error &&
        typeof error.statusCode === "number" && error.statusCode >= 400 && error.statusCode < 500) {
        return fail(reply, error.statusCode, "invalid_request");
      }
      if (error && typeof error === "object" && "code" in error && error.code === "P2034") {
        return fail(reply, 409, "transaction_conflict");
      }
      return fail(reply, 500, "server_error");
    });

    api.get("/apps", async (req, reply) => {
      const current = await browser(req, reply, true);
      if (!current) return reply;
      const apps = await db.botOAuthApp.findMany({
        where: { ownerId: current.userId }, orderBy: { createdAt: "desc" }, select: appFields,
      });
      return { apps };
    });

    api.post("/apps", { bodyLimit: 4096 }, async (req, reply) => {
      const current = await browser(req, reply, true);
      if (!current) return reply;
      if (!await register.allow(current.userId)) return fail(reply, 429, "rate_limited");
      if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
        return fail(reply, 415, "invalid_request");
      }
      const input = registration.safeParse(req.body);
      if (!input.success) return fail(reply, 400, "invalid_app");
      if (violatesContentPolicy(input.data.name, input.data.redirectUri)) return fail(reply, 400, "content_policy");
      const ownerId = current.userId;
      if (!await confirmed(current)) return fail(reply, 403, "step_up_required");
      if (!await active(db, ownerId)) return fail(reply, 403, "account_unavailable");
      const created = await db.$transaction(async (tx) => {
        if (await tx.botOAuthApp.count({ where: { ownerId } }) >= 10) return null;
        return tx.botOAuthApp.create({ data: { ...input.data, ownerId }, select: appFields });
      }, { isolationLevel: "Serializable" });
      if (!created) return fail(reply, 409, "app_limit");
      return reply.code(201).send({ app: created });
    });

    api.delete<{ Params: { id: string } }>("/apps/:id", async (req, reply) => {
      const current = await browser(req, reply, true);
      if (!current) return reply;
      if (!clientId.safeParse(req.params.id).success) return fail(reply, 404, "not_found");
      // Database cascades also remove pending consent, codes and access tokens.
      const removed = await db.botOAuthApp.deleteMany({
        where: { id: req.params.id, ownerId: current.userId },
      });
      if (!removed.count) return fail(reply, 404, "not_found");
      return reply.code(204).send();
    });

    api.get("/authorize", { exposeHeadRoute: false }, async (req, reply) => {
      const current = await browser(req, reply, false);
      if (!current) return reply;
      const input = authorization.safeParse(parsePairs(req.url.slice(req.url.indexOf("?") + 1)));
      if (!input.success) return fail(reply, 400, "invalid_request");
      const auth = input.data;
      const client = await db.botOAuthApp.findUnique({ where: { id: auth.client_id } });
      if (!client || client.redirectUri !== auth.redirect_uri || !isAllowed(auth.redirect_uri)) {
        return fail(reply, 400, "invalid_request");
      }
      const requested = scopes.safeParse(auth.scope.split(" "));
      if (!requested.success) return fail(reply, 400, "invalid_scope");
      const [owner, developer] = await Promise.all([
        active(db, current.userId), active(db, client.ownerId),
      ]);
      if (!owner || !developer) return fail(reply, 403, "account_unavailable");
      const request = secret();
      const now = new Date();
      await db.botOAuthRequest.deleteMany({ where: { expiresAt: { lte: now } } });
      await db.botOAuthCode.deleteMany({ where: { expiresAt: { lte: now } } });
      await db.botOAuthRequest.create({
        data: {
          requestHash: digest(request), sessionHash: digest(current.sessionId), userId: current.userId,
          appId: client.id, state: auth.state, scopes: requested.data,
          codeChallenge: auth.code_challenge, expiresAt: shortExpiry(),
        },
      });
      // Keep the API Origin on the same-origin form POST, never send a
      // referrer cross-origin. The redirect itself uses no-referrer.
      const callbackOrigin = new URL(client.redirectUri).origin;
      return reply.type("text/html; charset=utf-8")
        .header("Referrer-Policy", "same-origin")
        .header("Content-Security-Policy",
          "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' " + callbackOrigin)
        .send(consentPage({
          stepUpRequired: !await confirmed(current),
          language: negotiateLanguage({ acceptLanguage: req.headers["accept-language"] }),
          app: client, request, scopes: requested.data,
          account: owner.username ? "@" + owner.username : owner.id,
          developer: developer.username ? "@" + developer.username : developer.id,
        }));
    });

    api.post("/authorize", { bodyLimit: 4096 }, async (req, reply) => {
      const current = await browser(req, reply, false);
      if (!current) return reply;
      if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== form) {
        return fail(reply, 415, "invalid_request");
      }
      const input = approval.safeParse(req.body);
      if (!input.success) return fail(reply, 400, "invalid_request");
      if (input.data.decision === "allow" && !await confirmed(current)) {
        return fail(reply, 403, "step_up_required");
      }
      const requestHash = digest(input.data.request);
      const sessionHash = digest(current.sessionId);
      const callback = await db.$transaction(async (tx) => {
        const pending = await tx.botOAuthRequest.findUnique({ where: { requestHash } });
        if (!pending || pending.userId !== current.userId || pending.sessionHash !== sessionHash) return null;
        const consumed = await tx.botOAuthRequest.deleteMany({
          where: { requestHash, userId: current.userId, sessionHash, expiresAt: { gt: new Date() } },
        });
        if (!consumed.count) return null;
        const client = await tx.botOAuthApp.findUnique({ where: { id: pending.appId } });
        if (!client || !isAllowed(client.redirectUri)) return null;
        const url = new URL(client.redirectUri);
        url.searchParams.set("state", pending.state);
        if (input.data.decision === "deny") {
          url.searchParams.set("error", "access_denied");
          return url.href;
        }
        if (!await active(tx, current.userId) || !await active(tx, client.ownerId)) return null;
        const code = secret();
        await tx.botOAuthCode.create({
          data: {
            codeHash: digest(code), appId: client.id, userId: current.userId, scopes: pending.scopes,
            codeChallenge: pending.codeChallenge, redirectUri: client.redirectUri, expiresAt: shortExpiry(),
          },
        });
        url.searchParams.set("code", code);
        return url.href;
      }, { isolationLevel: "Serializable" });
      if (!callback) return fail(reply, 400, "invalid_request");
      // A 303 converts the browser's form POST into a fresh GET.
      return reply.redirect(callback, 303);
    });

    api.post("/token", { bodyLimit: 8192 }, async (req, reply) => {
      if (!await redeem.allow(req.ip)) return fail(reply, 429, "rate_limited");
      if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== form) {
        return fail(reply, 415, "invalid_request");
      }
      if (req.headers.authorization !== undefined || req.headers.cookie !== undefined) {
        return fail(reply, 400, "invalid_request");
      }
      const input = exchange.safeParse(req.body);
      if (!input.success || !isAllowed(input.data.redirect_uri)) return fail(reply, 400, "invalid_request");
      const grant = input.data;
      const challenge = createHash("sha256").update(grant.code_verifier).digest("base64url");
      const codeHash = digest(grant.code);
      const result = await db.$transaction(async (tx) => {
        const code = await tx.botOAuthCode.findUnique({ where: { codeHash } });
        if (!code || code.appId !== grant.client_id || code.redirectUri !== grant.redirect_uri ||
            code.codeChallenge !== challenge || !scopes.safeParse(code.scopes).success) return null;
        const consumed = await tx.botOAuthCode.deleteMany({
          where: { codeHash, expiresAt: { gt: new Date() } },
        });
        if (!consumed.count) return null;
        const client = await tx.botOAuthApp.findUnique({ where: { id: code.appId } });
        if (!client || client.redirectUri !== grant.redirect_uri ||
            !await active(tx, client.ownerId) || !await active(tx, code.userId)) return null;
        const ownerId = code.userId;
        const now = new Date();
        await tx.botToken.deleteMany({ where: { ownerId, expiresAt: { lte: now } } });
        if (await tx.botToken.count({ where: { ownerId } }) >= 10) return "token_limit";
        const token = issueBotToken("post");
        await tx.botToken.create({
          data: {
            ownerId, oauthAppId: client.id, name: "OAuth: " + client.name,
            tokenHash: hashBotToken(token), scopes: code.scopes,
            expiresAt: new Date(now.getTime() + accessSeconds * 1000),
          },
          select: { id: true },
        });
        return { access_token: token, token_type: "Bearer", expires_in: accessSeconds, scope: code.scopes.join(" ") };
      }, { isolationLevel: "Serializable" });
      if (!result) return fail(reply, 400, "invalid_grant");
      if (result === "token_limit") return fail(reply, 409, "token_limit");
      return reply.send(result);
    });
  }, { prefix: "/api/oauth" });
}
