import { bareBotToken, hashBotToken, issueBotToken } from "@blabber/api/lib/bot-token";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { stepUpState } from "@blabber/api/lib/step-up";
import { parseMentions } from "@blabber/api/lib/text";
import { MAX_POST_LENGTH } from "@blabber/api/routers/post";
import { isRestrictedPostLabel, violatesContentPolicy } from "@blabber/auth/content-policy";
import type { Database } from "@blabber/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

export type BotSessionInfo = {
  userId: string;
  sessionId: string;
  sessionCreatedAt: Date | string | null;
};

type BotOptions = {
  db: Database;
  webOrigins: readonly string[];
  sessionInfo: (request: FastifyRequest) => Promise<BotSessionInfo | null>;
  allowOAuth?: boolean;
  redis?: null; // force the per-instance limiter in tests
};

const scope = z.enum(["posts:read", "posts:write"]);
const issueInput = z.strictObject({
  name: z.string().trim().min(1).max(64).regex(/^[^\p{Cc}]+$/u),
  scopes: z.array(scope).min(1).max(2).refine((items) => new Set(items).size === items.length),
});
const postInput = z.strictObject({
  content: z.string().trim().min(1).max(MAX_POST_LENGTH)
    .refine((text) => !text.includes("\0") && !parseMentions(text).length),
});
const credentialSelect = {
  id: true, name: true, scopes: true, createdAt: true, expiresAt: true,
} as const;
const tokenTtl = 30 * 24 * 60 * 60 * 1000;

const prefix = "/api/bots/v1";
// Static, origin-relative links: never derive the public index from request headers or credentials.
const discovery = {
  version: "v1",
  docs: "/docs/bot-api",
  openapi: "/openapi/bot-v1.json",
  endpoints: [
    { method: "GET", path: prefix + "/me", auth: "bearer", scopes: [] },
    { method: "GET", path: prefix + "/posts", auth: "bearer", scopes: ["posts:read"] },
    { method: "POST", path: prefix + "/posts", auth: "bearer", scopes: ["posts:write"] },
    { method: "GET", path: prefix + "/tokens", auth: "session", scopes: [] },
    { method: "POST", path: prefix + "/tokens", auth: "session", scopes: [] },
    { method: "DELETE", path: prefix + "/tokens/{id}", auth: "session", scopes: [] },
    { method: "GET", path: prefix + "/inbox", auth: "dm-bearer", scopes: [] },
    { method: "GET", path: prefix + "/inbox/{threadId}", auth: "dm-bearer", scopes: [] },
    { method: "POST", path: prefix + "/inbox/{threadId}", auth: "dm-bearer", scopes: [] },
  ],
} as const;

function limited(reply: FastifyReply) {
  return reply.code(429).header("Retry-After", "60").send({ error: "rate_limited" });
}

// Check current account state on every use. In particular, a bot must not
// outlive the session purge on deactivation, or retain elevated access to
// posts after an owner takes their profile private. DB errors fail closed.
export async function activeOwner(db: Database, userId: string) {
  const [owner, state, deletion] = await Promise.all([
    db.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, isPrivate: true, suspendedUntil: true },
    }),
    db.accountState.findUnique({ where: { userId }, select: { deactivatedAt: true } }),
    db.accountDeletion.findFirst({
      where: { userId, cancelledAt: null, completedAt: null },
      select: { id: true },
    }),
  ]);
  if (!owner || owner.isPrivate || state?.deactivatedAt || deletion ||
      (owner.suspendedUntil && owner.suspendedUntil > new Date())) return null;
  return { id: owner.id, username: owner.username };
}

// PostMetaSocial has no Prisma relation. Join it *before* LIMIT, and
// require an explicit public marker. Re-check account availability in the
// same snapshot as the exported posts, even after bearer authorization.
function publicPosts(db: Database, ownerId: string) {
  return db.$queryRaw<{ id: string; content: string; title: string | null; createdAt: Date }[]>`
    SELECT p."id", p."content", m."title", p."createdAt"
      FROM "post" p
      JOIN "user" u ON u."id" = p."authorId"
      JOIN "post_meta_social" m ON m."postId" = p."id" AND m."authorId" = p."authorId"
     WHERE p."authorId" = ${ownerId} AND u."isPrivate" = false
       AND (u."suspendedUntil" IS NULL OR u."suspendedUntil" <= NOW())
       AND NOT EXISTS (SELECT 1 FROM "account_state" s WHERE s."userId" = u."id" AND s."deactivatedAt" IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1 FROM "account_deletion" d
          WHERE d."userId" = u."id"
            AND d."cancelledAt" IS NULL
            AND d."completedAt" IS NULL
       )
       AND p."parentId" IS NULL AND p."quotedPostId" IS NULL
       AND p."deletedAt" IS NULL AND p."scheduledAt" IS NULL
       AND NOT EXISTS (SELECT 1 FROM "post_moderation" h WHERE h."postId" = p."id")
       AND m."visibility" = 'public' AND m."spoiler" = false AND m."contentWarning" IS NULL
       AND ((m."threadId" IS NULL AND m."threadPosition" IS NULL)
            OR (m."threadId" = p."id" AND m."threadPosition" = 1))
     ORDER BY p."createdAt" DESC, p."id" DESC
     LIMIT 20
  `;
}

/** Separate session-only credential management from bearer-only automation.
 * A bot token is never exchanged for a session, a tRPC caller or an invite. */
export function registerBotRoutes(app: FastifyInstance, options: BotOptions) {
  const { db, sessionInfo, webOrigins } = options;
  const budget = (name: string, limit: number) => createSharedRateLimiter({
    name: "bots-v1-" + name, limit, windowMs: 60_000, redis: options.redis,
  });
  const traffic = budget("ip", 1200);
  const management = budget("manage", 30);
  const issuing = budget("issue", 5);
  const automation = budget("owner", 60);
  const publishing = budget("publish", 5);

  async function sessionOwner(req: FastifyRequest, reply: FastifyReply) {
    // Same-origin GETs may omit Origin. Mutations never may.
    const { origin, authorization } = req.headers;
    if ((req.method !== "GET" || origin !== undefined) && (!origin || !webOrigins.includes(origin))) {
      reply.code(403).send({ error: "invalid_origin" });
      return null;
    }
    const info = authorization === undefined ? await sessionInfo(req) : null;
    if (!info) {
      reply.code(401).send({ error: "session_required" });
      return null;
    }
    if (!await management.allow(info.userId)) {
      limited(reply);
      return null;
    }
    return info;
  }

  async function authorize(req: FastifyRequest, reply: FastifyReply, required?: z.infer<typeof scope>) {
    const token = bareBotToken("post", req.headers.authorization);
    const row = token && await db.botToken.findUnique({
      where: { tokenHash: hashBotToken(token) },
      select: { ...credentialSelect, ownerId: true, oauthApp: { select: { ownerId: true } } },
    });
    if (!row || row.expiresAt <= new Date()) {
      reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "invalid_token" });
      return null;
    }
    const { ownerId, oauthApp, ...credential } = row;
    if (oauthApp && (!options.allowOAuth || !await activeOwner(db, oauthApp.ownerId))) {
      reply.header("WWW-Authenticate", "Bearer").code(401).send({ error: "invalid_token" });
      return null;
    }
    if (!await automation.allow(ownerId)) {
      limited(reply);
      return null;
    }
    if (required && !credential.scopes.includes(required)) {
      reply.code(403).send({ error: "insufficient_scope" });
      return null;
    }
    const owner = await activeOwner(db, ownerId);
    if (!owner) {
      reply.code(403).send({ error: "account_unavailable" });
      return null;
    }
    return { owner, credential };
  }

  app.register(async (api) => {
    api.addHook("onRequest", async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      if (!await traffic.allow(req.ip)) return limited(reply);
      if (Object.keys(req.query as object).length) {
        return reply.code(400).send({ error: "unexpected_query" });
      }
    });

    api.get("/", { prefixTrailingSlash: "both" }, async () => discovery);

    api.get("/tokens", async (req, reply) => {
      const ownerId = (await sessionOwner(req, reply))?.userId;
      if (!ownerId) return reply;
      const tokens = await db.botToken.findMany({
        where: { ownerId, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        select: credentialSelect,
      });
      return { tokens };
    });

    api.post("/tokens", { bodyLimit: 4096 }, async (req, reply) => {
      const info = await sessionOwner(req, reply);
      if (!info) return reply;
      const ownerId = info.userId;
      // Minting a credential requires confirmed identity (step-up,
      // @blabber/api lib/step-up): a fresh sign-in or a recent
      // password/TOTP confirmation. The web UI opens the dialog on
      // this error and retries once.
      const confirmed = await stepUpState({
        user: { id: ownerId },
        session: { id: info.sessionId, createdAt: info.sessionCreatedAt },
      });
      if (!confirmed.confirmed) {
        return reply.code(403).send({ error: "step_up_required" });
      }
      if (!await issuing.allow(ownerId)) return limited(reply);
      const input = issueInput.safeParse(req.body);
      if (!input.success) return reply.code(400).send({ error: "invalid_credential" });
      if (!await activeOwner(db, ownerId)) return reply.code(403).send({ error: "account_unavailable" });

      const token = issueBotToken("post");
      const now = new Date();
      const credential = await db.$transaction(async (tx) => {
        await tx.botToken.deleteMany({ where: { ownerId, expiresAt: { lte: now } } });
        if (await tx.botToken.count({ where: { ownerId } }) >= 10) return null;
        return tx.botToken.create({
          data: {
            ...input.data, ownerId, tokenHash: hashBotToken(token),
            expiresAt: new Date(now.getTime() + tokenTtl),
          },
          select: credentialSelect,
        });
      }, { isolationLevel: "Serializable" }).catch((err: unknown) => {
        if (err && typeof err === "object" && "code" in err && err.code === "P2034") return "conflict";
        throw err;
      });
      if (!credential) return reply.code(409).send({ error: "token_limit" });
      if (credential === "conflict") return reply.code(409).send({ error: "retry_issuance" });
      return reply.code(201).send({ credential, token });
    });

    api.delete<{ Params: { id: string } }>("/tokens/:id", async (req, reply) => {
      const ownerId = (await sessionOwner(req, reply))?.userId;
      if (!ownerId) return reply;
      if (!z.uuid().safeParse(req.params.id).success) return reply.code(404).send({ error: "not_found" });
      const { count } = await db.botToken.deleteMany({ where: { id: req.params.id, ownerId } });
      if (!count) return reply.code(404).send({ error: "not_found" });
      return reply.code(204).send();
    });

    api.get("/me", async (req, reply) => (await authorize(req, reply)) ?? reply);

    api.get("/posts", async (req, reply) => {
      const access = await authorize(req, reply, "posts:read");
      if (!access) return reply;
      const posts = await publicPosts(db, access.owner.id);
      return { posts: posts.filter((post) => !violatesContentPolicy(post.content) && !isRestrictedPostLabel(post))
        .map(({ id, content, createdAt }) => ({ id, content, createdAt })) };
    });

    api.post("/posts", { bodyLimit: 4096 }, async (req, reply) => {
      const access = await authorize(req, reply, "posts:write");
      if (!access) return reply;
      const authorId = access.owner.id;
      if (!await publishing.allow(authorId)) return limited(reply);
      const input = postInput.safeParse(req.body);
      if (!input.success) return reply.code(400).send({ error: "invalid_post" });
      if (violatesContentPolicy(input.data.content) || isRestrictedPostLabel(input.data)) return reply.code(400).send({ error: "content_policy" });
      // Plain original posts only. None of the events which trigger
      // notifications (reply/quote/mention) are permitted on this route.
      const post = await db.$transaction(async (tx) => {
        const created = await tx.post.create({
          data: { authorId, content: input.data.content },
          select: { id: true, content: true, createdAt: true },
        });
        await tx.postMetaSocial.create({
          data: { authorId, postId: created.id, visibility: "public" },
        });
        return created;
      });
      return reply.code(201).send({ post });
    });
  }, { prefix });
}
