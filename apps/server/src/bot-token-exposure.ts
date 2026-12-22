import { timingSafeEqual } from "node:crypto";

import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import type { Database } from "@blabber/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

/** Private service-to-service intake; not part of Bot API discovery. */
export const exposurePath = "/api/bots/v1/internal/token-exposures";
const fingerprint = /^[0-9a-f]{64}$/;
const reportInput = z.strictObject({
  fingerprint: z.string().length(64).regex(fingerprint),
  source: z.enum(["github", "gitlab", "npm", "manual"]),
  reference: z.string().regex(/^(?:commit:[0-9a-f]{40}|alert:[1-9][0-9]{0,13})(?![\s\S])/).optional(),
});
type Report = z.infer<typeof reportInput>;

export async function revokeExposedToken(db: Database, report: Report) {
  const { fingerprint: hash, source, reference } = report;
  await db.$transaction(async tx => {
    const now = new Date();
    const [postToken, inboxToken] = await Promise.all([
      tx.botToken.findUnique({
        where: { tokenHash: hash },
        select: { id: true, ownerId: true, oauthAppId: true },
      }),
      tx.botAccount.findUnique({
        where: { tokenHash: hash },
        select: { id: true, ownerId: true },
      }),
    ]);
    if (postToken) {
      const removed = await tx.botToken.deleteMany({
        where: { id: postToken.id, tokenHash: hash, expiresAt: { gt: now } },
      });
      if (removed.count === 1) {
        await tx.botTokenIncident.create({
          data: { ownerId: postToken.ownerId, kind: postToken.oauthAppId === null ? "personal" : "oauth", source, reference },
        });
      }
    }
    if (inboxToken) {
      // Do not disable/delete the bot or invalidate a freshly rotated token.
      const removed = await tx.botAccount.updateMany({
        where: { id: inboxToken.id, tokenHash: hash, tokenExpiresAt: { gt: now } },
        data: { tokenId: null, tokenHash: null, tokenExpiresAt: null },
      });
      if (removed.count === 1) {
        await tx.botTokenIncident.create({
          data: { ownerId: inboxToken.ownerId, kind: "dm", source, reference },
        });
      }
    }
  });
}

export function registerBotTokenExposureRoute(app: FastifyInstance, options: {
  db: Database;
  secret: string | undefined;
  redis?: null;
}) {
  if (options.secret?.length !== 64 || !fingerprint.test(options.secret) || /^0+$/.test(options.secret)) return;
  const expected = Buffer.from(options.secret, "hex");
  const limit = createSharedRateLimiter({
    name: "bot-exposure-relay", limit: 120, windowMs: 60_000, redis: options.redis,
  });
  app.post(exposurePath, {
    bodyLimit: 1024,
    onRequest: async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      // Authenticate before parsing any untrusted JSON; never accept cookies
      // or allow a browser to send a cross-origin service request.
      const header = req.headers.authorization;
      const bearer = typeof header === "string" && /^Bearer [0-9a-f]{64}$/.test(header)
        ? Buffer.from(header.substring(7), "hex") : null;
      if (req.headers.origin !== undefined || req.headers.cookie !== undefined || !bearer || !timingSafeEqual(expected, bearer)) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      if (!(await limit.allow("relay"))) {
        return reply.code(429).header("Retry-After", "60").send({ error: "rate_limited" });
      }
    },
  }, async (req, reply) => {
    const input = reportInput.safeParse(req.body);
    if (!input.success || req.url.includes("?")) return reply.code(400).send({ error: "invalid_report" });
    try {
      await revokeExposedToken(options.db, input.data);
      // Do not expose a credential-validity oracle, including to the relay.
      return reply.code(204).send();
    } catch {
      // Do not pass Prisma errors/parameters (which can include a digest),
      // request bodies, authorization headers or source details to logs.
      req.log.error({ route: exposurePath }, "bot_token_exposure_failed");
      return reply.code(503).send({ error: "temporarily_unavailable" });
    }
  });
}
