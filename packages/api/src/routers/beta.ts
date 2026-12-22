import { createHash } from "node:crypto";
import { readSmtpConfig, sendMail } from "@blabber/auth";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, publicProcedure, router } from "../index";
import { effectiveRole, writeAudit, writeErrorLog } from "../lib/admin";
import { assertStaffTwoFactor, assertStepUp, type StepUpSession, hasPasskey } from "../lib/step-up";
import { safeErrorSummary } from "../lib/error-sanitize";
import {
  BETA_TESTER_BADGE_SLUG,
  FEEDBACK_CATEGORIES,
  FEEDBACK_MAX_LENGTH,
  FEEDBACK_MIN_LENGTH,
  FEEDBACK_STATUSES,
  WAITLIST_STATUSES,
  checkInvite,
  cleanFeedbackMessage,
  cleanPagePath,
  clientErrorKey,
  createInvite,
  inviteState,
  isBetaInviteOnly,
  normalizeEmail,
  redeemInvite,
  remainingUses,
  sanitizeClientError,
} from "../lib/beta";
import { enqueueEmail } from "../lib/email";
import { createSharedRateLimiter } from "../lib/rate-limit";
import { communityInvitesRouter } from "./community-invites";

/**
 * Closed beta API (Etap Beta 7, docs/beta-readiness.md): public config /
 * invite validation / waitlist, protected feedback + tour state + client
 * error reports, and admin invite/waitlist/feedback management.
 * Registration enforcement itself lives in the auth signup hook
 * (apps/server/src/services.ts) — this router never creates accounts.
 */

type Ctx = { session: { user: { id: string; email?: string | null } } | null; db: unknown };

function db(ctx: Ctx): any {
  return ctx.db as any;
}

async function requireAdmin(
  ctx: { session: { user: { id: string } } & StepUpSession; db: unknown },
  options: { stepUp?: boolean } = {},
) {
  const me = await db(ctx as Ctx).user.findUnique({
    where: { id: ctx.session.user.id },
    select: { id: true, email: true, emailVerified: true, role: true, twoFactorEnabled: true },
  });
  if (!me || effectiveRole(me) !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Admin access required" });
  }
  await assertStaffTwoFactor(db(ctx as Ctx), me.id, {
    totp: Boolean(me.twoFactorEnabled),
    passkey: me.twoFactorEnabled
      ? false
      : await hasPasskey(db(ctx as Ctx), me.id),
  });
  if (options.stepUp) await assertStepUp(ctx.session);
  return me as { id: string; email: string | null };
}

// RC1: counted in Redis when REDIS_URL is set (one budget across
// instances), in-memory fallback while Redis is down. allow() never
// throws, so a Redis outage cannot fail these endpoints.
const waitlistLimiter = createSharedRateLimiter({ name: "beta-waitlist", limit: 5, windowMs: 60 * 60_000 });
const feedbackLimiter = createSharedRateLimiter({ name: "beta-feedback", limit: 10, windowMs: 60 * 60_000 });
const clientErrorLimiter = createSharedRateLimiter({ name: "beta-client-error", limit: 3, windowMs: 10 * 60_000 });
const inviteCheckLimiter = createSharedRateLimiter({ name: "beta-invite-check", limit: 30, windowMs: 10 * 60_000 });

function tooMany(): never {
  throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many requests" });
}

// A repeat tap or concurrent request cannot add another staff-queue item.
// Use an opaque, namespaced key; the request accepts no private documents,
// email addresses, target user ids or free-form messages.
function verificationRequestKey(userId: string) {
  return "profile-review:" + createHash("sha256").update(userId).digest("hex");
}

const pageInput = z.object({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
});

function inviteView(invite: any) {
  return {
    id: invite.id as string,
    code: invite.code as string,
    label: (invite.label ?? null) as string | null,
    maxUses: invite.maxUses as number,
    usedCount: invite.usedCount as number,
    remainingUses: remainingUses(invite),
    state: inviteState(invite),
    expiresAt: invite.expiresAt ?? null,
    revokedAt: invite.revokedAt ?? null,
    createdAt: invite.createdAt,
    redemptionCount: invite._count?.redemptions ?? invite.usedCount,
  };
}

export const betaRouter = router({
  community: communityInvitesRouter,

  /** Public launch config for landing / register. No secrets. */
  config: publicProcedure.query(() => ({ inviteOnly: isBetaInviteOnly() })),

  validateInvite: publicProcedure
    .input(z.object({ code: z.string().trim().min(1).max(40) }))
    .query(async ({ ctx, input }) => {
      if (!(await inviteCheckLimiter.allow(input.code.toUpperCase()))) tooMany();
      try {
        return await checkInvite(db(ctx), input.code);
      } catch {
        // Pre-migration: report not_found rather than crashing the form.
        return { state: "not_found" as const, valid: false };
      }
    }),

  joinWaitlist: publicProcedure
    .input(
      z.object({
        email: z.email().max(254),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const email = normalizeEmail(input.email);
      if (!(await waitlistLimiter.allow(email))) tooMany();
      const existing = await db(ctx).betaWaitlist.findUnique({ where: { email } });
      if (existing) return { ok: true, already: true, status: existing.status as string };
      await db(ctx).betaWaitlist.create({
        data: { email, note: input.note?.trim() || null },
      });
      return { ok: true, already: false, status: "waiting" };
    }),

  /** Own beta standing: badge + redemption (for settings/help surfaces). */
  myBeta: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const [redemption, badge] = await Promise.all([
      db(ctx).betaInviteRedemption.findUnique({ where: { userId } }).catch(() => null),
      db(ctx)
        .userBadge.findFirst({
          where: { userId, badge: { slug: BETA_TESTER_BADGE_SLUG } },
          select: { createdAt: true },
        })
        .catch(() => null),
    ]);
    return {
      isBetaTester: Boolean(badge || redemption),
      redeemedAt: redemption?.createdAt ?? badge?.createdAt ?? null,
    };
  }),

  /** Redeem a code on an existing account (e.g. invited after signup). */
  redeemInvite: protectedProcedure
    .input(z.object({ code: z.string().trim().min(1).max(40) }))
    .mutation(async ({ ctx, input }) => {
      const result = await redeemInvite(db(ctx), {
        code: input.code,
        userId: ctx.session.user.id,
        email: ctx.session.user.email ?? null,
      });
      if (!result.ok) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `invite_${result.state}` });
      }
      return result;
    }),

  submitFeedback: protectedProcedure
    .input(
      z.object({
        category: z.enum(FEEDBACK_CATEGORIES).default("other"),
        message: z.string().trim().min(FEEDBACK_MIN_LENGTH).max(FEEDBACK_MAX_LENGTH),
        pagePath: z.string().max(600).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!(await feedbackLimiter.allow(ctx.session.user.id))) tooMany();
      const row = await db(ctx).feedback.create({
        data: {
          userId: ctx.session.user.id,
          category: input.category,
          message: cleanFeedbackMessage(input.message),
          pagePath: cleanPagePath(input.pagePath),
        },
      });
      return { id: row.id as string };
    }),

  verificationRequestStatus: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      // The input partitions client caches, not authorization.
      if (input.userId !== me) throw new TRPCError({ code: "FORBIDDEN" });
      const row = await db(ctx).feedback.findFirst({
        where: { id: verificationRequestKey(me), userId: me, category: "verification" },
        select: { status: true },
      });
      return { status: !row ? "none" as const : row.status === "closed" ? "closed" as const : "pending" as const };
    }),

  requestVerification: protectedProcedure
    .input(z.void().optional())
    .mutation(async ({ ctx }) => {
      const me = ctx.session.user.id;
      if (!(await feedbackLimiter.allow(me))) tooMany();
      return ctx.db.$transaction(async tx => {
        // Serialize with the account deletion worker. It takes FOR UPDATE
        // before clearing these records; don't leave an orphan after deletion.
        const [account] = await tx.$queryRaw<{ verified: boolean }[]>`
          SELECT verified FROM "user" WHERE id = ${me} FOR SHARE
        `;
        if (!account) throw new TRPCError({ code: "NOT_FOUND" });
        if (account.verified) return { submitted: false };
        const inserted = await tx.feedback.createMany({
          data: [{ id: verificationRequestKey(me), userId: me, category: "verification", message: "" }],
          skipDuplicates: true,
        });
        return { submitted: inserted.count === 1 };
      });
    }),

  tourState: protectedProcedure.query(async ({ ctx }) => {
    const row = await db(ctx)
      .betaTourState.findUnique({ where: { userId: ctx.session.user.id } })
      .catch(() => null);
    return {
      step: (row?.step ?? 0) as number,
      dismissed: Boolean(row?.dismissedAt),
      completed: Boolean(row?.completedAt),
    };
  }),

  setTourState: protectedProcedure
    .input(
      z.object({
        step: z.number().int().min(0).max(20).optional(),
        dismissed: z.boolean().optional(),
        completed: z.boolean().optional(),
        reset: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const data = input.reset
        ? { step: 0, dismissedAt: null, completedAt: null }
        : {
            ...(input.step !== undefined ? { step: input.step } : {}),
            ...(input.dismissed !== undefined
              ? { dismissedAt: input.dismissed ? new Date() : null }
              : {}),
            ...(input.completed !== undefined
              ? { completedAt: input.completed ? new Date() : null }
              : {}),
          };
      const row = await db(ctx).betaTourState.upsert({
        where: { userId },
        create: { userId, step: 0, ...data },
        update: data,
      });
      return {
        step: row.step as number,
        dismissed: Boolean(row.dismissedAt),
        completed: Boolean(row.completedAt),
      };
    }),

  /**
   * Client error capture into the existing ErrorLog (admin Errors tab).
   * Public so landing errors are visible too; heavily rate-limited per
   * identical message and sanitized (no query strings / credentials).
   */
  reportClientError: publicProcedure
    .input(
      z.object({
        message: z.string().trim().min(1).max(2000),
        stack: z.string().max(12000).optional(),
        path: z.string().max(600).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!(await clientErrorLimiter.allow(clientErrorKey(input)))) return { ok: true, dropped: true };
      const clean = sanitizeClientError(input);
      await writeErrorLog(db(ctx), {
        source: "client",
        message: clean.message,
        stack: clean.stack,
        path: clean.path,
        userId: ctx.session?.user.id ?? null,
      });
      return { ok: true, dropped: false };
    }),

  /* ---------------- admin ---------------- */

  adminStats: protectedProcedure.query(async ({ ctx }) => {
    await requireAdmin(ctx);
    const [invites, waiting, invited, feedbackOpen, redemptions] = await Promise.all([
      db(ctx).betaInvite.count(),
      db(ctx).betaWaitlist.count({ where: { status: "waiting" } }),
      db(ctx).betaWaitlist.count({ where: { status: "invited" } }),
      db(ctx).feedback.count({ where: { status: "open", category: { not: "verification" } } }),
      db(ctx).betaInviteRedemption.count(),
    ]);
    return {
      inviteOnly: isBetaInviteOnly(),
      invites,
      waiting,
      invited,
      feedbackOpen,
      redemptions,
    };
  }),

  adminCreateInvite: protectedProcedure
    .input(
      z.object({
        label: z.string().trim().max(120).optional(),
        maxUses: z.number().int().min(1).max(1000).default(1),
        expiresInDays: z.number().int().min(1).max(365).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const actor = await requireAdmin(ctx, { stepUp: true });
      const invite = await createInvite(db(ctx), {
        label: input.label?.trim() || null,
        maxUses: input.maxUses,
        expiresAt: input.expiresInDays
          ? new Date(Date.now() + input.expiresInDays * 86_400_000)
          : null,
        createdById: actor.id,
      });
      await writeAudit(db(ctx), {
        actorId: actor.id,
        action: "beta.invite.create",
        targetType: "beta_invite",
        targetId: invite.id,
        details: { maxUses: input.maxUses },
      });
      return inviteView(invite);
    }),

  adminListInvites: protectedProcedure.input(pageInput).query(async ({ ctx, input }) => {
    await requireAdmin(ctx);
    const rows = await db(ctx).betaInvite.findMany({
      orderBy: { createdAt: "desc" },
      take: input.limit,
      skip: input.offset,
      include: { _count: { select: { redemptions: true } } },
    });
    return rows.map(inviteView);
  }),

  adminRevokeInvite: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requireAdmin(ctx);
      const row = await db(ctx).betaInvite.update({
        where: { id: input.id },
        data: { revokedAt: new Date() },
      });
      await writeAudit(db(ctx), {
        actorId: actor.id,
        action: "beta.invite.revoke",
        targetType: "beta_invite",
        targetId: input.id,
      });
      return inviteView(row);
    }),

  adminListWaitlist: protectedProcedure
    .input(pageInput.extend({ status: z.enum(WAITLIST_STATUSES).optional() }))
    .query(async ({ ctx, input }) => {
      await requireAdmin(ctx);
      return db(ctx).betaWaitlist.findMany({
        where: input.status ? { status: input.status } : undefined,
        orderBy: { createdAt: "asc" },
        take: input.limit,
        skip: input.offset,
      });
    }),

  /**
   * Move a waitlist entry. "invited" mints a single-use code (14 days),
   * stores it on the entry and emails it when SMTP is configured;
   * `emailed` says whether mail went out or was queued for delivery
   * with retry (RC1); `emailQueued` distinguishes the two.
   */
  adminSetWaitlistStatus: protectedProcedure
    .input(z.object({ id: z.string().min(1), status: z.enum(WAITLIST_STATUSES) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requireAdmin(ctx);
      const entry = await db(ctx).betaWaitlist.findUnique({ where: { id: input.id } });
      if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Waitlist entry not found" });

      let inviteCode: string | null = entry.inviteCode ?? null;
      let emailed = false;
      let emailQueued = false;
      if (input.status === "invited" && !inviteCode) {
        const invite = await createInvite(db(ctx), {
          label: `waitlist:${entry.email}`,
          maxUses: 1,
          expiresAt: new Date(Date.now() + 14 * 86_400_000),
          createdById: actor.id,
        });
        inviteCode = invite.code;
      }
      const row = await db(ctx).betaWaitlist.update({
        where: { id: input.id },
        data: { status: input.status, inviteCode },
      });
      if (input.status === "invited" && inviteCode) {
        const smtp = readSmtpConfig(process.env);
        const origin = (process.env.CORS_ORIGIN ?? "").split(",")[0]?.trim().replace(/\/+$/, "") ?? "";
        if (smtp) {
          const mail = {
            to: entry.email as string,
            subject: "Your incommon beta invite",
            kind: "beta-invite",
            text: [
              "Hi,",
              "",
              "You are invited to the incommon closed beta.",
              `Invite code: ${inviteCode}`,
              origin ? `Create your account: ${origin}/register?invite=${inviteCode}` : "",
              "The code works once and expires in 14 days.",
            ]
              .filter(Boolean)
              .join("\n"),
          };
          // RC1: queue with retry instead of SMTP inside the mutation.
          // `emailed` keeps its meaning for the panel (mail is on its
          // way); emailQueued distinguishes queued from sent inline.
          try {
            await enqueueEmail(db(ctx), mail, {
              dedupeKey: `beta-invite-mail:${entry.id}:${inviteCode}`,
            });
            emailed = true;
            emailQueued = true;
          } catch {
            try {
              await sendMail(smtp, mail);
              emailed = true;
            } catch (error) {
              console.error("[beta] waitlist invite mail failed", safeErrorSummary(error));
            }
          }
        }
      }
      await writeAudit(db(ctx), {
        actorId: actor.id,
        action: "beta.waitlist.status",
        targetType: "beta_waitlist",
        targetId: input.id,
        details: { status: input.status, emailed, emailQueued },
      });
      return { ...row, emailed, emailQueued };
    }),

  adminListFeedback: protectedProcedure
    .input(pageInput.extend({ status: z.enum(FEEDBACK_STATUSES).optional() }))
    .query(async ({ ctx, input }) => {
      await requireAdmin(ctx);
      const rows = await db(ctx).feedback.findMany({
        where: { category: { not: "verification" }, ...(input.status && { status: input.status }) },
        orderBy: { createdAt: "desc" },
        take: input.limit,
        skip: input.offset,
      });
      // Attach author identity for triage (admin-only surface).
      const userIds = [...new Set(rows.map((r: any) => r.userId).filter(Boolean))];
      const users = userIds.length
        ? await db(ctx).user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, username: true, email: true },
          })
        : [];
      const byId = new Map(users.map((u: any) => [u.id, u]));
      return rows.map((row: any) => ({ ...row, author: byId.get(row.userId) ?? null }));
    }),

  adminSetFeedbackStatus: protectedProcedure
    .input(z.object({ id: z.string().min(1), status: z.enum(FEEDBACK_STATUSES) }))
    .mutation(async ({ ctx, input }) => {
      const actor = await requireAdmin(ctx);
      const row = await db(ctx).feedback.update({
        where: { id: input.id, category: { not: "verification" } },
        data: {
          status: input.status,
          reviewedById: input.status === "open" ? null : actor.id,
          reviewedAt: input.status === "open" ? null : new Date(),
        },
      });
      await writeAudit(db(ctx), {
        actorId: actor.id,
        action: "beta.feedback.status",
        targetType: "feedback",
        targetId: input.id,
        details: { status: input.status },
      });
      return row;
    }),
});
