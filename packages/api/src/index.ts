import { initTRPC, TRPCError } from "@trpc/server";

import type { Context } from "./context";
import { isCanonicalUsername } from "@blabber/auth/username";

import { suspensionBlocksPath, suspensionCache } from "./lib/admin";
import { usernameBlocksPath } from "./lib/username-gate";
import { assertAllowedContent, redactRestrictedContent } from "./lib/content-policy";
import { maskTrpcErrorShape } from "./lib/error-sanitize";
import { metricsMiddleware } from "./lib/monitoring";
import { enforceTrpcRateLimit } from "./lib/trpc-rate-limit";

export const t = initTRPC.context<Context>().create({
  // Internal errors reach the client as a generic message only:
  // Prisma/driver details (tables, constraints, user values) stay
  // server-side. Deliberate user-facing errors keep their contract
  // messages (the web UI maps them to i18n strings).
  errorFormatter({ shape, error }) {
    return maskTrpcErrorShape(shape, error.code);
  },
});

export const router = t.router;

// RC1 monitoring: time every procedure into the in-memory registry the
// admin monitoring tab reads (lib/monitoring.ts). Recording never
// throws and adds no I/O. On protectedProcedure it sits after the
// auth/suspension check below, so it measures handler time.
//
// Global rate limits (lib/trpc-rate-limit.ts) run on both procedure
// kinds: category rules for expensive/abusable paths, generous
// defaults elsewhere, keyed by user and/or the ctx.ip the HTTP layer
// resolved. On protectedProcedure the limit sits right after the
// session check, before the suspension lookup, so a flood costs one
// counter hit instead of a database read.
const rateLimitMiddleware = t.middleware(async ({ ctx, path, type, next }) => {
  await enforceTrpcRateLimit({ ctx, path, type });
  return next();
});

export const publicProcedure = t.procedure
  .use(metricsMiddleware())
  .use(rateLimitMiddleware);

export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.session) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Authentication required",
      cause: "No session",
    });
  }
  return next({ ctx: { ...ctx, session: ctx.session } });
}).use(rateLimitMiddleware).use(async ({ ctx, next, path }) => {
  // Suspension enforcement (Etap 6, docs/admin.md): one cached lookup per
  // user per instance (30s TTL). Fails open before the admin migration
  // runs, because the suspendedUntil column does not exist yet. Suspended
  // users may still file/read appeals and read their own admin status.
  if (suspensionBlocksPath(path)) {
    const until = await suspensionCache.check(ctx.session.user.id, async (userId) => {
      const row = await (ctx.db as any).user.findUnique({
        where: { id: userId },
        select: { suspendedUntil: true },
      });
      return row?.suspendedUntil ?? null;
    });
    if (until) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `Account suspended until ${until.toISOString()}`,
        cause: "Suspended",
      });
    }
  }
  // Username requirement, enforced server-side (lib/username-gate.ts):
  // the dialog is only the friendly face of this gate. The session user
  // carries the handle and there is no cookie cache, so this costs no
  // extra query and a just-claimed handle passes on the next request.
  // Deliberately no "missing field means pass" fallback: Better Auth may
  // omit a null handle from the session, which is exactly the account
  // this gate exists for.
  if (usernameBlocksPath(path) &&
      !isCanonicalUsername((ctx.session.user as { username?: unknown }).username)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Username required",
      cause: "UsernameRequired",
    });
  }
  return next({
    ctx: {
      ...ctx,
      session: ctx.session,
    },
  });
}).use(metricsMiddleware()).use(async ({ type, path, getRawInput, next }) => {
  // Reviewers must see evidence through their existing permission-checked
  // routes. Users must be able to report a prohibited URL or appeal a decision.
  const staffPublication = ["admin.saveAnnouncement", "admin.saveDailyQuestion", "admin.saveBadge"].includes(path);
  if ((path.startsWith("admin.") && !staffPublication) || path.startsWith("monitoring.") ||
      path === "post.report" || path === "beta.submitFeedback" ||
      path === "chat.signal" || path === "chat.pollSignals") {
    return next();
  }
  if (type === "mutation") assertAllowedContent(await getRawInput());
  const result = await next();
  if (!result.ok) return result;
  return { ...result, data: redactRestrictedContent(result.data) };
});
