import { violatesContentPolicy } from "@blabber/auth/content-policy";
import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { botPrincipal, isBotOwnerActive, newBotDMToken } from "../lib/bot-account";
import { createSharedRateLimiter } from "../lib/rate-limit";
import { assertStepUp } from "../lib/step-up";

const limit = 10;
const issueBudget = createSharedRateLimiter({ name: "bot-account-issue", limit: 5, windowMs: 60_000 });
const botId = z.cuid();
const byId = z.strictObject({ id: botId });
const details = {
  name: z.string().trim().min(1).max(50).regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u),
  bio: z.string().trim().max(300).regex(/^[^\u0000\u202a-\u202e\u2066-\u2069]*$/u),
};
const profileSelect = {
  id: true, handle: true, name: true, bio: true, enabled: true, createdAt: true, updatedAt: true,
  owner: { select: { id: true, name: true, username: true } }, tokenExpiresAt: true,
} as const;
const clearToken = { tokenId: null, tokenHash: null, tokenExpiresAt: null };
type Profile = {
  id: string; handle: string; name: string; bio: string; enabled: boolean;
  createdAt: Date; updatedAt: Date; tokenExpiresAt: Date | null;
  owner: { id: string; name: string; username: string | null };
};

function profile(row: Profile, viewer: string) {
  const canManage = row.owner.id === viewer;
  return {
    id: row.id, handle: row.handle, name: row.name, bio: row.bio, enabled: row.enabled,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    owner: { id: row.owner.id, name: row.owner.name, username: row.owner.username },
    canManage,
    tokenExpiresAt: canManage && row.tokenExpiresAt && row.tokenExpiresAt > new Date()
      ? row.tokenExpiresAt : null,
  };
}

function unavailable() {
  return new TRPCError({ code: "NOT_FOUND", message: "Bot not available" });
}

type BotTx = Pick<Database, "botAccount" | "adminAuditLog" | "user" | "accountState" | "accountDeletion">;
type Action = "create" | "update" | "enable" | "disable" | "issue" | "revoke";

// Recheck eligibility inside every transaction. A former admin can still
// disable or revoke their own bot, but cannot reactivate it, mint new
// credentials or change its identity. Mutations never accept an owner ID.
async function change<T>(
  db: Database,
  ownerId: string,
  action: Action,
  run: (tx: BotTx) => Promise<{ id: string; result: T }>,
): Promise<T> {
  try {
    return await db.$transaction(async (tx) => {
      const actor = await botPrincipal(tx, ownerId);
      if (!actor || (!actor.canOwn && action !== "disable" && action !== "revoke")) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Active public administrator required" });
      }
      const { id, result } = await run(tx);
      await tx.adminAuditLog.create({
        data: { actorId: ownerId, action: "bot." + action, targetType: "bot", targetId: id },
      });
      return result;
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code === "P2025") throw unavailable();
    if (code === "P2002" || code === "P2034") {
      throw new TRPCError({ code: "CONFLICT", message: "Bot handle taken or bot changed; refresh and retry" });
    }
    // Never return database diagnostics (which can include credential metadata).
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Could not save bot changes" });
  }
}

export const botAccountRouter = router({
  permissions: protectedProcedure.query(async ({ ctx }) => ({
    canCreate: await isBotOwnerActive(ctx.db, ctx.session.user.id), limit,
  })),

  list: protectedProcedure.query(async ({ ctx }) => {
    const ownerId = ctx.session.user.id;
    if (!await botPrincipal(ctx.db, ownerId)) return [];
    const rows = await ctx.db.botAccount.findMany({
      where: { ownerId }, select: profileSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit,
    });
    return rows.map((row) => profile(row, ownerId));
  }),

  get: protectedProcedure.input(byId).query(async ({ ctx, input }) => {
    const viewer = ctx.session.user.id;
    if (!await botPrincipal(ctx.db, viewer)) throw unavailable();
    const row = await ctx.db.botAccount.findUnique({ where: { id: input.id }, select: profileSelect });
    if (!row) throw unavailable();
    const ownerId = row.owner.id;
    if (ownerId !== viewer) {
      if (!row.enabled || !await isBotOwnerActive(ctx.db, ownerId)) throw unavailable();
      const blocked = await ctx.db.blockedUser.findFirst({
        where: { OR: [
          { blockerId: ownerId, blockedId: viewer },
          { blockerId: viewer, blockedId: ownerId },
        ] },
        select: { blockerId: true },
      });
      if (blocked) throw unavailable();
    }
    return profile(row, viewer);
  }),

  create: protectedProcedure.input(z.strictObject({
    ...details, handle: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,30}$/),
  })).mutation(async ({ ctx, input }) => {
    const ownerId = ctx.session.user.id;
    return change(ctx.db, ownerId, "create", async (tx) => {
      if (violatesContentPolicy(input.handle, input.name, input.bio)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "content_policy" });
      }
      if (await tx.botAccount.count({ where: { ownerId } }) >= limit) {
        throw new TRPCError({ code: "CONFLICT", message: "Bot account limit reached" });
      }
      const row = await tx.botAccount.create({
        data: { ...input, ownerId, enabled: false }, select: profileSelect,
      });
      return { id: row.id, result: profile(row, ownerId) };
    });
  }),

  update: protectedProcedure.input(z.strictObject({ id: botId, ...details })).mutation(async ({ ctx, input }) => {
    const ownerId = ctx.session.user.id;
    return change(ctx.db, ownerId, "update", async (tx) => {
      if (violatesContentPolicy(input.name, input.bio)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "content_policy" });
      }
      const row = await tx.botAccount.update({
        where: { id: input.id, ownerId }, data: { name: input.name, bio: input.bio }, select: profileSelect,
      });
      return { id: row.id, result: profile(row, ownerId) };
    });
  }),

  setEnabled: protectedProcedure.input(z.strictObject({ id: botId, enabled: z.boolean() }))
    .mutation(async ({ ctx, input: { id, enabled } }) => {
      const ownerId = ctx.session.user.id;
      return change(ctx.db, ownerId, enabled ? "enable" : "disable", async (tx) => {
        const row = await tx.botAccount.update({
          where: { id, ownerId }, data: enabled ? { enabled } : { enabled, ...clearToken }, select: profileSelect,
        });
        return { id, result: profile(row, ownerId) };
      });
    }),

  issueToken: protectedProcedure.input(byId).mutation(async ({ ctx, input: { id } }) => {
    // Minting a credential is a sensitive action (lib/step-up.ts);
    // revoking one never is.
    await assertStepUp(ctx.session);
    const ownerId = ctx.session.user.id;
    if (!await issueBudget.allow(ownerId)) throw new TRPCError({ code: "TOO_MANY_REQUESTS" });
    return change(ctx.db, ownerId, "issue", async (tx) => {
      const { token, data } = newBotDMToken();
      await tx.botAccount.update({ where: { id, ownerId, enabled: true }, data, select: { id: true } });
      return { id, result: { token, expiresAt: data.tokenExpiresAt } };
    });
  }),

  revokeToken: protectedProcedure.input(byId).mutation(async ({ ctx, input: { id } }) => {
    const ownerId = ctx.session.user.id;
    return change(ctx.db, ownerId, "revoke", async (tx) => {
      await tx.botAccount.update({ where: { id, ownerId }, data: clearToken, select: { id: true } });
      return { id, result: { revoked: true } };
    });
  }),
});
