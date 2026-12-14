import { initTRPC, TRPCError } from "@trpc/server";

import type { Context } from "./context";
import { suspensionBlocksPath, suspensionCache } from "./lib/admin";

export const t = initTRPC.context<Context>().create();

export const router = t.router;

export const publicProcedure = t.procedure;

export const protectedProcedure = t.procedure.use(async ({ ctx, next, path }) => {
  if (!ctx.session) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Authentication required",
      cause: "No session",
    });
  }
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
  return next({
    ctx: {
      ...ctx,
      session: ctx.session,
    },
  });
});
