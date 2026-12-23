import type { Database } from "@blabber/db";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, publicProcedure, router } from "../index";
import {
  configuredProviders,
  deletionDate,
  deletionState,
  latestDeletionOrder,
  normalizeFieldVisibility,
  PROFILE_FIELDS,
  smtpConfigured,
} from "../lib/account";
import { contentPreferencesInput, presentContentPreferences, readContentPreferences } from "../lib/content-preferences";
import { runDataExport } from "../lib/data-export";
import { enqueueJob } from "../lib/jobs";
import { createSharedRateLimiter } from "../lib/rate-limit";
import { isMissingTableError } from "../lib/social";
import {
  assertStepUp,
  STEP_UP_FRESH_MS,
  STEP_UP_GRANT_MS,
  STEP_UP_INVALID_MESSAGE,
  stepUpGrants,
  stepUpMethods,
  stepUpState,
} from "../lib/step-up";

/**
 * Step-up confirmation attempts (lib/step-up.ts). Better Auth already
 * locks TOTP after repeated failures; this bounds password guessing
 * through the confirmation dialog per account.
 */
const stepUpAttemptBudget = createSharedRateLimiter({
  name: "step-up-attempts",
  limit: 10,
  windowMs: 10 * 60_000,
});

/**
 * Account & security (Etap 5, docs/account.md). Auth mechanics (email
 * verification, password reset, OAuth, TOTP 2FA, multi-session) live in
 * better-auth and are called from the web client directly; this router
 * owns the app-side state: provider availability, field visibility /
 * privacy center, deactivation, deletion grace, login events, device
 * sessions and the full data export.
 *
 * Before migration 20261215060000_account the side tables do not exist:
 * reads degrade to defaults with `migrationPending: true`, writes that
 * need the tables fail with a clear message instead of a Prisma error.
 */

const visibilitySchema = z.enum(["everyone", "followers", "onlyMe"]);
const chatAudienceSchema = z.enum(["everyone", "following", "nobody"]);

const groupInviteAudience = z.enum(["everyone", "mutuals", "nobody"]);
function parsedInviteAudience(value: unknown): z.infer<typeof groupInviteAudience> {
  const result = groupInviteAudience.safeParse(value);
  return result.success ? result.data : "nobody";
}

const incidentKind = z.enum(["personal", "oauth", "dm"]);
const incidentSource = z.enum(["github", "gitlab", "npm", "manual"]);

async function accountState(db: any, userId: string) {
  try {
    return await db.accountState.findUnique({ where: { userId } });
  } catch (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
}

type AccountTx = Pick<Database, "accountState" | "accountDeletion" | "session">;

function readLatestDeletion(db: Pick<Database, "accountDeletion">, userId: string) {
  return db.accountDeletion.findFirst({
    where: { userId },
    orderBy: latestDeletionOrder(),
  });
}

async function latestDeletion(db: Database, userId: string) {
  try {
    return await readLatestDeletion(db, userId);
  } catch (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
}

function migrationError(): TRPCError {
  return new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "Account migration 20261215060000_account has not been applied yet",
  });
}

// The user row exists even before the first account settings / deletion row.
// Take the same lock as the deletion worker, then read the current state.
async function withAccountLock<T>(
  db: Database,
  userId: string,
  write: (tx: AccountTx) => Promise<T>,
): Promise<T> {
  try {
    return await db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "user" WHERE id = ${userId} FOR UPDATE`;
      if (!rows.length) throw new TRPCError({ code: "UNAUTHORIZED" });
      return write(tx);
    });
  } catch (error) {
    if (isMissingTableError(error)) throw migrationError();
    throw error;
  }
}

export const accountRouter = router({
  botTokenIncidents: protectedProcedure
    .input(z.strictObject({ userId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      if (input.userId !== userId) throw new TRPCError({ code: "FORBIDDEN" });
      try {
        const rows = await ctx.db.botTokenIncident.findMany({
          where: { ownerId: userId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 25,
          select: { id: true, kind: true, source: true, reference: true, createdAt: true },
        });
        return { items: rows.flatMap(row => {
          const kind = incidentKind.safeParse(row.kind);
          const source = incidentSource.safeParse(row.source);
          return kind.success && source.success ? [{
            id: row.id, kind: kind.data, source: source.data, reference: row.reference,
            createdAt: row.createdAt.toISOString(),
          }] : [];
        }) };
      } catch (error) {
        if (isMissingTableError(error)) return { items: [] };
        throw error;
      }
    }),

  contentPreferences: protectedProcedure.query(({ ctx }) =>
    readContentPreferences(ctx.db, ctx.session.user.id)),

  setContentPreferences: protectedProcedure.input(contentPreferencesInput).mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    await ctx.db.contentPreference.upsert({
      where: { userId }, create: { userId, ...input }, update: input, select: { userId: true },
    });
    return presentContentPreferences(input);
  }),

  /** Which sign-in options this deployment actually offers. Public: the
   *  login/register pages render OAuth buttons only for configured
   *  providers, and the forgot-password page knows whether mail can go
   *  out at all. */
  providers: publicProcedure.query(({ ctx }) => ({
    providers: configuredProviders(process.env),
    smtpConfigured: smtpConfigured(process.env),
    passkeys: ctx.authCapabilities?.passkeys === true,
  })),

  status: protectedProcedure.query(async ({ ctx }) => {
    const db = ctx.db as any;
    const me = ctx.session.user.id;
    const [user, state, deletion, loginEvents] = await Promise.all([
      db.user.findUnique({
        where: { id: me },
        select: {
          email: true,
          emailVerified: true,
          twoFactorEnabled: true,
          isPrivate: true,
          chatWhoCanMessage: true,
          chatWhoCanCall: true,
          chatReadReceipts: true,
          chatShowActivity: true,
        },
      }),
      accountState(db, me),
      latestDeletion(db, me),
      db.loginEvent
        ? db.loginEvent
            .findMany({ where: { userId: me }, orderBy: { createdAt: "desc" }, take: 20 })
            .catch((error: unknown) => {
              if (isMissingTableError(error)) return null;
              throw error;
            })
        : Promise.resolve(null),
    ]);
    // A vanished account must not produce a reassuring set of default settings.
    if (!user) throw new TRPCError({ code: "UNAUTHORIZED" });
    const deletionInfo = deletionState(deletion);
    return {
      email: user?.email ?? ctx.session.user.email,
      emailVerified: Boolean(user?.emailVerified),
      // Session metadata may lag a settings change or omit this plugin field.
      twoFactorEnabled: user.twoFactorEnabled === true,
      deactivatedAt: state?.deactivatedAt?.toISOString() ?? null,
      fieldVisibility: normalizeFieldVisibility(state?.fieldVisibility),
      privacy: {
        isPrivate: Boolean(user?.isPrivate),
        chatWhoCanMessage: user?.chatWhoCanMessage ?? "everyone",
        chatWhoCanCall: user?.chatWhoCanCall ?? "everyone",
        chatReadReceipts: user?.chatReadReceipts ?? true,
        chatShowActivity: user?.chatShowActivity ?? true,
      },
      deletion:
        deletionInfo.status === "grace" || deletionInfo.status === "due"
          ? {
              status: deletionInfo.status,
              requestedAt: deletionInfo.requestedAt.toISOString(),
              deleteAfter: deletionInfo.deleteAfter.toISOString(),
              daysLeft: deletionInfo.status === "grace" ? deletionInfo.daysLeft : 0,
            }
          : { status: deletionInfo.status },
      loginEvents: (loginEvents ?? []).map((event: any) => ({
        id: event.id,
        ipAddress: event.ipAddress,
        userAgent: event.userAgent,
        isNewDevice: event.isNewDevice,
        seen: Boolean(event.seenAt),
        createdAt: event.createdAt.toISOString(),
      })),
      unseenNewDeviceLogins: (loginEvents ?? []).filter(
        (event: any) => event.isNewDevice && !event.seenAt,
      ).length,
      migrationPending: loginEvents === null,
    };
  }),

  markLoginEventsSeen: protectedProcedure.mutation(async ({ ctx }) => {
    const db = ctx.db as any;
    try {
      await db.loginEvent.updateMany({
        where: { userId: ctx.session.user.id, seenAt: null },
        data: { seenAt: new Date() },
      });
    } catch (error) {
      if (!isMissingTableError(error)) throw error;
    }
    return { ok: true };
  }),

  /** Device sessions (no tokens leave the server). Revoke by row id. */
  sessions: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.session.findMany({
      where: { userId: ctx.session.user.id, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      select: { id: true, ipAddress: true, userAgent: true, createdAt: true, expiresAt: true },
    });
    const currentId = (ctx.session.session as any)?.id;
    return rows.map((row) => ({
      id: row.id,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      current: row.id === currentId,
    }));
  }),

  revokeSession: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      if (input.id === (ctx.session.session as any)?.id) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Use sign out for the current session" });
      }
      const result = await (ctx.db as any).session.deleteMany({
        where: { id: input.id, userId: ctx.session.user.id },
      });
      return { revoked: result.count > 0 };
    }),

  /* ---------------- privacy center ---------------- */

  // The viewer ID scopes query caches after account switches; it is not authorization.
  groupInvitePreference: protectedProcedure
    .input(z.strictObject({ userId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      if (input.userId !== me) throw new TRPCError({ code: "FORBIDDEN" });
      const row = await ctx.db.user.findUniqueOrThrow({
        where: { id: me }, select: { chatWhoCanInvite: true },
      });
      return { audience: parsedInviteAudience(row.chatWhoCanInvite) };
    }),

  setGroupInvitePreference: protectedProcedure
    .input(z.strictObject({ userId: z.string().min(1), audience: groupInviteAudience }))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      if (input.userId !== me) throw new TRPCError({ code: "FORBIDDEN" });
      return ctx.db.$transaction(async tx => {
        // Queue and acceptance use the same recipient lock; a new request
        // cannot slip between a successful opt-out and invalidation.
        const [row] = await tx.$queryRaw<{ chatWhoCanInvite: string }[]>`
          SELECT "chatWhoCanInvite" FROM "user" WHERE id = ${me} FOR UPDATE
        `;
        if (!row) throw new TRPCError({ code: "UNAUTHORIZED" });
        const previous = parsedInviteAudience(row.chatWhoCanInvite);
        if (row.chatWhoCanInvite !== input.audience) {
          await tx.user.update({ where: { id: me }, data: { chatWhoCanInvite: input.audience }, select: { id: true } });
        }
        // Close pending requests when tightening, without touching active
        // memberships, and retain the cooldown if the setting is widened later.
        if (previous !== input.audience &&
            (input.audience === "nobody" || (previous === "everyone" && input.audience === "mutuals"))) {
          await tx.conversationJoinRequest.updateMany({
            where: { recipientId: me, status: "pending" }, data: { status: "closed" },
          });
          await tx.spaceMembership.updateMany({
            where: { userId: me, status: "pending" }, data: { status: "closed", role: "member" },
          });
        }
        return { audience: input.audience };
      });
    }),

  setFieldVisibility: protectedProcedure
    .input(z.object({ field: z.enum(PROFILE_FIELDS), visibility: visibilitySchema }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      return withAccountLock(ctx.db, userId, async (tx) => {
        const state = await tx.accountState.findUnique({ where: { userId } });
        const fieldVisibility = {
          ...normalizeFieldVisibility(state?.fieldVisibility),
          [input.field]: input.visibility,
        };
        await tx.accountState.upsert({
          where: { userId },
          create: { userId, fieldVisibility },
          update: { fieldVisibility },
        });
        return { fieldVisibility };
      });
    }),

  /** Chat privacy + private-account flag, gathered into the privacy
   *  center (same columns the chat settings already write). */
  updatePrivacy: protectedProcedure
    .input(
      z.object({
        isPrivate: z.boolean().optional(),
        chatWhoCanMessage: chatAudienceSchema.optional(),
        chatWhoCanCall: chatAudienceSchema.optional(),
        chatReadReceipts: z.boolean().optional(),
        chatShowActivity: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await (ctx.db as any).user.update({ where: { id: ctx.session.user.id }, data: input });
      return { ok: true };
    }),

  /* ---------------- step-up confirmation ---------------- */

  /**
   * Whether this session currently counts as confirmed identity, and
   * which proofs the account can present (lib/step-up.ts). Drives the
   * confirmation dialog; sensitive procedures enforce server-side
   * regardless of what the client shows.
   */
  stepUpStatus: protectedProcedure.query(async ({ ctx }) => {
    const [state, methods] = await Promise.all([
      stepUpState(ctx.session),
      stepUpMethods(ctx.db as any, ctx.session.user.id),
    ]);
    return {
      confirmed: state.confirmed,
      until: state.until?.toISOString() ?? null,
      via: state.via,
      methods,
      freshWindowMinutes: STEP_UP_FRESH_MS / 60_000,
      grantMinutes: STEP_UP_GRANT_MS / 60_000,
    };
  }),

  /**
   * Re-prove identity with a password, TOTP code or backup code
   * (verified by Better Auth through the injected verifier) and mint
   * a short grant bound to this session. Passkey/OAuth accounts
   * confirm by signing in again instead — that produces a fresh
   * session, which the same gate accepts.
   */
  stepUp: protectedProcedure
    .input(
      z.strictObject({
        method: z.enum(["password", "totp", "backupCode"]),
        secret: z.string().min(1).max(256),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const sessionId = (ctx.session.session as any)?.id as string | undefined;
      if (!sessionId) throw new TRPCError({ code: "UNAUTHORIZED" });
      if (!(await stepUpAttemptBudget.allow(userId))) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many requests. Please try again later.",
        });
      }
      const methods = await stepUpMethods(ctx.db as any, userId);
      const available =
        input.method === "password" ? methods.password : methods.totp;
      if (!available || !ctx.stepUp) {
        throw new TRPCError({ code: "FORBIDDEN", message: STEP_UP_INVALID_MESSAGE });
      }
      const verified = await ctx.stepUp
        .verify(input.method, input.secret)
        .catch(() => false);
      if (!verified) {
        throw new TRPCError({ code: "FORBIDDEN", message: STEP_UP_INVALID_MESSAGE });
      }
      const until = await stepUpGrants().grant(sessionId, userId);
      return { confirmed: true, until: until.toISOString(), via: "grant" as const };
    }),

  /* ---------------- deactivation & deletion ---------------- */

  deactivate: protectedProcedure.mutation(async ({ ctx }) => {
    await assertStepUp(ctx.session);
    const userId = ctx.session.user.id;
    return withAccountLock(ctx.db, userId, async (tx) => {
      const deactivatedAt = new Date();
      await tx.accountState.upsert({
        where: { userId },
        create: { userId, deactivatedAt },
        update: { deactivatedAt },
      });
      // Sign out everywhere or roll back the deactivation.
      await tx.session.deleteMany({ where: { userId } });
      return { deactivated: true };
    });
  }),

  reactivate: protectedProcedure.mutation(async ({ ctx }) => {
    const db = ctx.db as any;
    try {
      await db.accountState.updateMany({
        where: { userId: ctx.session.user.id },
        data: { deactivatedAt: null },
      });
    } catch (error) {
      if (isMissingTableError(error)) throw migrationError();
      throw error;
    }
    return { deactivated: false };
  }),

  requestDeletion: protectedProcedure
    .input(z.object({ confirm: z.literal("DELETE") }))
    .mutation(async ({ ctx }) => {
      await assertStepUp(ctx.session);
      const userId = ctx.session.user.id;
      const result = await withAccountLock(ctx.db, userId, async (tx) => {
        const existing = await readLatestDeletion(tx, userId);
        if (existing && !existing.cancelledAt && !existing.completedAt) {
          return { row: existing, alreadyRequested: true };
        }
        // Older versions could leave pending duplicates behind a cancellation.
        // Never allow one of those deadlines to shorten a fresh grace period.
        const requestedAt = new Date(Math.max(Date.now(), (existing?.requestedAt.getTime() ?? 0) + 1));
        if (existing) {
          await tx.accountDeletion.updateMany({
            where: { userId, cancelledAt: null, completedAt: null },
            data: { cancelledAt: requestedAt },
          });
        }
        const row = await tx.accountDeletion.create({
          data: { userId, requestedAt, deleteAfter: deletionDate(requestedAt) },
        });
        return { row, alreadyRequested: false };
      });
      // The hourly sweep also handles an unavailable queue. Keep best-effort
      // scheduling outside the transaction so a missing queue can't abort it.
      const { row, alreadyRequested } = result;
      if (!alreadyRequested) {
        await enqueueJob(ctx.db, {
          type: "account-delete",
          payload: { userId, deletionId: row.id },
          runAt: row.deleteAfter,
          dedupeKey: `account-delete:${row.id}`,
        }).catch(() => undefined);
      }
      return { deleteAfter: row.deleteAfter.toISOString(), alreadyRequested };
    }),

  cancelDeletion: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    return withAccountLock(ctx.db, userId, async (tx) => {
      const result = await tx.accountDeletion.updateMany({
        where: { userId, cancelledAt: null, completedAt: null },
        data: { cancelledAt: new Date() },
      });
      return { cancelled: result.count > 0 };
    });
  }),

  /* ---------------- export ---------------- */

  /**
   * Full data export with completeness manifest (lib/data-export.ts):
   * step-up confirmed, rate limited, audited, and announced by email.
   * Truncation and unavailable domains are signalled in the manifest,
   * never silent.
   */
  exportData: protectedProcedure.query(({ ctx }) => runDataExport(ctx as never)),
});
