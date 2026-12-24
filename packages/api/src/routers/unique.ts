import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { effectiveRole, isStaff } from "../lib/admin";
import { assertStaffTwoFactor, assertStepUp, type StepUpSession, hasPasskey } from "../lib/step-up";
import { INTEREST_SLUGS } from "../lib/extras";
import { viewerExclusions } from "../lib/features";
import { enqueueJob } from "../lib/jobs";
import { createPresignedDownloadUrls, isOwnUploadKey } from "../lib/s3";
import {
  ALL_INTEREST_SLUGS,
  EXTRA_INTEREST_SLUGS,
  MAX_CUSTOM_INTERESTS,
  MAX_INTERESTS_V2,
  PROJECT_COLUMNS,
  PROJECT_STATUSES,
  canAsk,
  canManageProject,
  capsuleDTO,
  capsulePrivateKey,
  conversationStarters,
  isCapsuleOpen,
  matchScoreV2,
  normalizeSkills,
  rankSimilarAnswers,
  rateLimitExceeded,
  slugifyCustomInterest,
  splitInterestSelection,
  utcDayStart,
  type AskWho,
  type ConversationStarter,
} from "../lib/unique";

// Etap 4 — funkcje unikalne (docs/unique.md): Daily Question, Common
// Ground 2.0, Common Projects, Time Capsule, Quiet Mode prefs, Ask Me.
// Models live in schema/unique.prisma; cross-file ids are plain TEXT, so
// ctx.db is `any` here like the other stage routers.

const DAY_MS = 24 * 60 * 60 * 1000;
const userSelect = { id: true, name: true, username: true, image: true } as const;
const urlSchema = z
  .string()
  .trim()
  .max(1000)
  .refine((v) => /^https?:\/\/\S+$/i.test(v), "Enter a full URL starting with https://");

type Ctx = {
  db: any;
  session: { user: { id: string; email?: string | null } } & StepUpSession;
};

/**
 * Capsule media may reference a private upload (voice notes use the
 * chat presign purpose): store only the object key, never a public URL
 * for it, and only when the caller owns the key. Public/external URLs
 * pass through unchanged.
 */
function normalizeCapsuleMedia(value: string, userId: string): string {
  const key = capsulePrivateKey(value);
  if (!key) return value;
  if (!isOwnUploadKey(key, userId)) throw badRequest("Invalid attachment");
  return key;
}

/** Presigned GETs for every private capsule media value in `capsules`. */
async function resolveCapsuleMedia(
  capsules: Array<{ mediaUrls?: string[]; audioUrl?: string | null }>,
): Promise<Map<string, string>> {
  const keys = capsules.flatMap((capsule) =>
    [...(capsule.mediaUrls ?? []), capsule.audioUrl ?? ""]
      .map(capsulePrivateKey)
      .filter((key): key is string => Boolean(key)),
  );
  return keys.length ? createPresignedDownloadUrls(keys) : new Map();
}
const me = (ctx: Ctx) => ctx.session.user.id;
const db = (ctx: Ctx) => ctx.db as any;

function notFound(what = "Not found") {
  return new TRPCError({ code: "NOT_FOUND", message: what });
}
function forbidden(message = "Forbidden") {
  return new TRPCError({ code: "FORBIDDEN", message });
}
function badRequest(message: string) {
  return new TRPCError({ code: "BAD_REQUEST", message });
}


/* Explicit output DTOs: rows come from `db as any`, and an inferred
 * `any` output collapses to `never` in the web tRPC options proxy. */
export type ProposalDTO = {
  id: string;
  text: string;
  status: string;
  reviewNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
};
export type ModeratedProposalDTO = {
  id: string;
  text: string;
  status: string;
  author: UniquePersonDTO | null;
  createdAt: string;
  reviewedAt: string | null;
};
export type GoalDTO = {
  id: string;
  title: string;
  description: string | null;
  interestSlug: string | null;
  targetDate: string | null;
  isPublic: boolean;
  memberCount: number;
  joined: boolean;
  isCreator: boolean;
  creator: UniquePersonDTO | null;
  createdAt: string;
};
export type ProjectListDTO = {
  id: string;
  title: string;
  description: string | null;
  skills: string[];
  status: string;
  isPublic: boolean;
  lookingFor: boolean;
  coverUrl: string | null;
  memberCount: number;
  taskCount: number;
  isMember: boolean;
  owner: UniquePersonDTO | null;
  updatedAt: string;
  createdAt: string;
};
export type AskDTO = {
  id: string;
  question: string;
  answer: string | null;
  status: string;
  isAnonymous: boolean;
  asker: UniquePersonDTO | null;
  createdAt: string;
  answeredAt: string | null;
};

export type ProjectDetailDTO = {
  id: string;
  title: string;
  description: string | null;
  skills: string[];
  status: string;
  isPublic: boolean;
  lookingFor: boolean;
  coverUrl: string | null;
  conversationId: string | null;
  owner: UniquePersonDTO | null;
  myRole: string | null;
  isMember: boolean;
  canManage: boolean;
  members: Array<{ user: UniquePersonDTO | null; role: string; joinedAt: string }>;
  tasks: Array<{
    id: string;
    title: string;
    description: string | null;
    column: string;
    assignee: UniquePersonDTO | null;
    createdById: string;
    dueAt: string | null;
    createdAt: string;
  }>;
  updates: Array<{
    id: string;
    title: string | null;
    body: string;
    mediaUrl: string | null;
    linkUrl: string | null;
    isPublic: boolean;
    author: UniquePersonDTO | null;
    createdAt: string;
  }>;
  files: Array<{
    id: string;
    name: string;
    url: string;
    kind: string;
    addedById: string;
    createdAt: string;
  }>;
  applications: Array<{
    id: string;
    message: string;
    skills: string[];
    status: string;
    applicant: UniquePersonDTO | null;
    createdAt: string;
  }>;
  myApplication: { id: string; status: string } | null;
  createdAt: string;
  updatedAt: string;
};
export type SentAskDTO = {
  id: string;
  question: string;
  answer: string | null;
  status: string;
  isAnonymous: boolean;
  recipient: UniquePersonDTO | null;
  createdAt: string;
  answeredAt: string | null;
};
export type ProfileAskDTO = {
  id: string;
  question: string;
  answer: string | null;
  isAnonymous: boolean;
  asker: UniquePersonDTO | null;
  answeredAt: string | null;
};
export type UniqueNotificationDTO = {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  actor: UniquePersonDTO | null;
  readAt: string | null;
  createdAt: string;
};

async function usersById(ctx: Ctx, ids: readonly string[]) {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return new Map<string, any>();
  const rows = await db(ctx).user.findMany({
    where: { id: { in: unique } },
    select: userSelect,
  });
  return new Map(rows.map((u: any) => [u.id, u]));
}

export type UniquePersonDTO = {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  bio: string | null;
  isSelf: boolean;
  isFollowing: boolean;
};

function personDTO(
  user: any,
  followingIds: readonly string[] = [],
  viewerId?: string,
): UniquePersonDTO | null {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    username: user.username ?? null,
    image: user.image ?? null,
    bio: user.bio ?? null,
    isSelf: user.id === viewerId,
    isFollowing: followingIds.includes(user.id),
  };
}

async function notify(
  ctx: Ctx,
  userId: string,
  kind: string,
  payload: Record<string, unknown> = {},
) {
  if (userId === me(ctx)) return;
  await db(ctx)
    .uniqueNotification.create({ data: { userId, kind, payload } })
    .catch(() => undefined);
}

async function requireStaff(ctx: Ctx, options: { stepUp?: boolean } = {}) {
  const row = await db(ctx).user.findUnique({
    where: { id: me(ctx) },
    select: { role: true, email: true, emailVerified: true, twoFactorEnabled: true },
  });
  if (!row) throw forbidden("Staff only");
  const role = effectiveRole(row);
  if (!isStaff(role)) throw forbidden("Staff only");
  await assertStaffTwoFactor(db(ctx), me(ctx), {
    totp: Boolean(row.twoFactorEnabled),
    passkey: row.twoFactorEnabled
      ? false
      : await hasPasskey(db(ctx), me(ctx)),
  });
  if (options.stepUp) await assertStepUp(ctx.session);
  return role;
}

const PREFS_DEFAULTS = {
  hideFromMatches: false,
  interestsVisibility: "everyone",
  askWho: "everyone",
  askAllowAnonymous: true,
  quietEnabled: false,
  quietHideStats: true,
  quietNoRecommendations: true,
  quietChronological: true,
  quietNoInfiniteScroll: true,
  quietStartMin: null as number | null,
  quietEndMin: null as number | null,
  quietDailyLimitMin: null as number | null,
};

async function getPrefs(ctx: Ctx, userId: string) {
  const row = await db(ctx)
    .userUniquePrefs.findUnique({ where: { userId } })
    .catch(() => null);
  return { ...PREFS_DEFAULTS, ...(row ?? {}), userId };
}

async function blockedEitherWay(ctx: Ctx, a: string, b: string): Promise<boolean> {
  const row = await db(ctx).blockedUser.findFirst({
    where: {
      OR: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
    select: { blockerId: true },
  });
  return Boolean(row);
}

/** All catalog slugs (base + extended) a user picked. */
async function mySlugs(ctx: Ctx, userId: string): Promise<string[]> {
  const [base, extra] = await Promise.all([
    db(ctx).userInterest.findMany({ where: { userId }, select: { slug: true } }),
    db(ctx)
      .userInterestExt.findMany({ where: { userId }, select: { slug: true } })
      .catch(() => []),
  ]);
  return [...base.map((r: any) => r.slug), ...extra.map((r: any) => r.slug)];
}

async function todayQuestion(ctx: Ctx) {
  return db(ctx)
    .dailyQuestion.findFirst({
      where: { isActive: true, scheduledFor: utcDayStart() },
    })
    .catch(() => null);
}

async function answersWithAuthors(ctx: Ctx, questionId: string, viewerId: string) {
  const exclusions = await viewerExclusions(db(ctx), viewerId);
  const rows = await db(ctx).dailyAnswer.findMany({
    where: {
      questionId,
      ...(exclusions.authorIds.length ? { userId: { notIn: exclusions.authorIds } } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: 300,
  });
  const users = await usersById(
    ctx,
    rows.map((r: any) => r.userId),
  );
  return rows.map((row: any) => ({
    id: row.id,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    isMine: row.userId === viewerId,
    author: personDTO(users.get(row.userId), exclusions.followingIds, viewerId),
  }));
}

export const uniqueRouter = router({
  /* ---------------------------------------------------------------- */
  /* Preferences (visibility / ask / quiet)                            */
  /* ---------------------------------------------------------------- */
  prefs: protectedProcedure.query(
    async ({
      ctx,
    }): Promise<{
      hideFromMatches: boolean;
      interestsVisibility: string;
      askWho: string;
      askAllowAnonymous: boolean;
      quietEnabled: boolean;
      quietHideStats: boolean;
      quietNoRecommendations: boolean;
      quietChronological: boolean;
      quietNoInfiniteScroll: boolean;
      quietStartMin: number | null;
      quietEndMin: number | null;
      quietDailyLimitMin: number | null;
    }> => {
      const prefs = await getPrefs(ctx as Ctx, me(ctx as Ctx));
      const { userId: _userId, updatedAt: _updatedAt, ...rest } = prefs as any;
      return rest;
    },
  ),

  setPrefs: protectedProcedure
    .input(
      z.object({
        hideFromMatches: z.boolean().optional(),
        interestsVisibility: z.enum(["everyone", "followers", "nobody"]).optional(),
        askWho: z.enum(["everyone", "following", "friends", "nobody"]).optional(),
        askAllowAnonymous: z.boolean().optional(),
        quietEnabled: z.boolean().optional(),
        quietHideStats: z.boolean().optional(),
        quietNoRecommendations: z.boolean().optional(),
        quietChronological: z.boolean().optional(),
        quietNoInfiniteScroll: z.boolean().optional(),
        quietStartMin: z.number().int().min(0).max(1439).nullable().optional(),
        quietEndMin: z.number().int().min(0).max(1439).nullable().optional(),
        quietDailyLimitMin: z.number().int().min(5).max(24 * 60).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = me(ctx as Ctx);
      const row = await db(ctx as Ctx).userUniquePrefs.upsert({
        where: { userId },
        create: { userId, ...input },
        update: input,
      });
      const { userId: _u, updatedAt: _t, ...rest } = row;
      return rest;
    }),

  /* ---------------------------------------------------------------- */
  /* Daily Question                                                    */
  /* ---------------------------------------------------------------- */
  dailyToday: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    const question = await todayQuestion(c);
    if (!question) return { question: null, myAnswer: null, answers: [], answerCount: 0 };
    const answers = await answersWithAuthors(c, question.id, me(c));
    return {
      question: {
        id: question.id,
        text: question.text,
        scheduledFor: question.scheduledFor.toISOString(),
      },
      myAnswer: answers.find((a: any) => a.isMine) ?? null,
      answers,
      answerCount: answers.length,
    };
  }),

  dailyAnswer: protectedProcedure
    .input(z.object({ content: z.string().trim().min(1).max(1000) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const question = await todayQuestion(c);
      if (!question) throw badRequest("No question scheduled for today");
      const row = await db(c).dailyAnswer.upsert({
        where: { questionId_userId: { questionId: question.id, userId: me(c) } },
        create: { questionId: question.id, userId: me(c), content: input.content },
        update: { content: input.content },
      });
      return { id: row.id, content: row.content, updatedAt: row.updatedAt.toISOString() };
    }),

  dailyDeleteAnswer: protectedProcedure.mutation(async ({ ctx }) => {
    const c = ctx as Ctx;
    const question = await todayQuestion(c);
    if (!question) return { deleted: false };
    const result = await db(c).dailyAnswer.deleteMany({
      where: { questionId: question.id, userId: me(c) },
    });
    return { deleted: result.count > 0 };
  }),

  dailySimilar: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    const question = await todayQuestion(c);
    if (!question) return { needsAnswer: true, people: [] };
    const mine = await db(c).dailyAnswer.findUnique({
      where: { questionId_userId: { questionId: question.id, userId: me(c) } },
    });
    if (!mine) return { needsAnswer: true, people: [] };
    const exclusions = await viewerExclusions(db(c), me(c));
    const others = await db(c).dailyAnswer.findMany({
      where: {
        questionId: question.id,
        userId: { notIn: [me(c), ...exclusions.authorIds] },
      },
      take: 500,
    });
    const ranked = rankSimilarAnswers(
      mine.content,
      others.map((r: any) => ({ userId: r.userId, content: r.content })),
      10,
    );
    const users = await usersById(
      c,
      ranked.map((r) => r.userId),
    );
    return {
      needsAnswer: false,
      people: ranked.map((r) => ({
        author: personDTO(users.get(r.userId), exclusions.followingIds, me(c)),
        content: r.content,
        score: r.score,
        sharedTokens: r.sharedTokens,
      })),
    };
  }),

  dailyArchive: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(60).default(30) }).optional())
    .query(
      async ({
        ctx,
        input,
      }): Promise<{
        items: Array<{
          id: string;
          text: string;
          scheduledFor: string;
          answerCount: number;
          iAnswered: boolean;
        }>;
      }> => {
      const c = ctx as Ctx;
      const questions = await db(c)
        .dailyQuestion.findMany({
          where: { isActive: true, scheduledFor: { lt: utcDayStart() } },
          orderBy: { scheduledFor: "desc" },
          take: input?.limit ?? 30,
        })
        .catch(() => []);
      if (!questions.length) return { items: [] };
      const ids = questions.map((q: any) => q.id);
      const [counts, mine] = await Promise.all([
        db(c).dailyAnswer.groupBy({
          by: ["questionId"],
          where: { questionId: { in: ids } },
          _count: { _all: true },
        }),
        db(c).dailyAnswer.findMany({
          where: { questionId: { in: ids }, userId: me(c) },
          select: { questionId: true },
        }),
      ]);
      const countById = new Map(counts.map((r: any) => [r.questionId, r._count._all]));
      const mineSet = new Set(mine.map((r: any) => r.questionId));
      return {
        items: questions.map((q: any) => ({
          id: q.id,
          text: q.text,
          scheduledFor: q.scheduledFor.toISOString(),
          answerCount: countById.get(q.id) ?? 0,
          iAnswered: mineSet.has(q.id),
        })),
        };
      },
    ),

  dailyArchiveQuestion: protectedProcedure
    .input(z.object({ questionId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const question = await db(c).dailyQuestion.findUnique({
        where: { id: input.questionId },
      });
      if (!question || !question.isActive) throw notFound("Question not found");
      if (question.scheduledFor.getTime() > utcDayStart().getTime()) {
        throw forbidden("This question is scheduled for a future day");
      }
      const answers = await answersWithAuthors(c, question.id, me(c));
      return {
        question: {
          id: question.id,
          text: question.text,
          scheduledFor: question.scheduledFor.toISOString(),
        },
        answers,
        answerCount: answers.length,
      };
    }),

  proposeQuestion: protectedProcedure
    .input(z.object({ text: z.string().trim().min(8).max(240) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const recent = await db(c).dailyQuestionProposal.findMany({
        where: { authorId: me(c), createdAt: { gte: new Date(Date.now() - DAY_MS) } },
        select: { createdAt: true },
      });
      if (rateLimitExceeded(recent.map((r: any) => r.createdAt), new Date(), 3, DAY_MS)) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many proposals, try again tomorrow",
        });
      }
      const row = await db(c).dailyQuestionProposal.create({
        data: { authorId: me(c), text: input.text },
      });
      return { id: row.id, status: row.status, createdAt: row.createdAt.toISOString() };
    }),

  myProposals: protectedProcedure.query(async ({ ctx }): Promise<ProposalDTO[]> => {
    const rows = await db(ctx as Ctx).dailyQuestionProposal.findMany({
      where: { authorId: me(ctx as Ctx) },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return rows.map((r: any) => ({
      id: r.id,
      text: r.text,
      status: r.status,
      reviewNote: r.reviewNote,
      createdAt: r.createdAt.toISOString(),
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
    }));
  }),

  moderateProposals: protectedProcedure.query(async ({ ctx }): Promise<ModeratedProposalDTO[]> => {
    const c = ctx as Ctx;
    await requireStaff(c);
    const rows = await db(c).dailyQuestionProposal.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 100,
    });
    const users = await usersById(
      c,
      rows.map((r: any) => r.authorId),
    );
    return rows.map((r: any) => ({
      id: r.id,
      text: r.text,
      status: r.status,
      author: personDTO(users.get(r.authorId)),
      createdAt: r.createdAt.toISOString(),
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
    }));
  }),

  reviewProposal: protectedProcedure
    .input(
      z.object({
        proposalId: z.string().min(1),
        decision: z.enum(["approved", "rejected"]),
        note: z.string().trim().max(300).optional(),
        /** ISO date; approval schedules the question for that UTC day.
         * Omitted = next day without a scheduled question (from tomorrow). */
        scheduledFor: z.string().datetime().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await requireStaff(c);
      const proposal = await db(c).dailyQuestionProposal.findUnique({
        where: { id: input.proposalId },
      });
      if (!proposal) throw notFound("Proposal not found");
      if (proposal.status !== "pending") throw badRequest("Proposal already reviewed");

      let scheduledQuestionId: string | null = null;
      let scheduledFor: Date | null = null;
      if (input.decision === "approved") {
        if (input.scheduledFor) {
          scheduledFor = utcDayStart(new Date(input.scheduledFor));
          const clash = await db(c).dailyQuestion.findFirst({
            where: { scheduledFor },
            select: { id: true },
          });
          if (clash) throw badRequest("A question is already scheduled for that day");
        } else {
          // Next free day starting tomorrow (bounded scan).
          const taken = await db(c).dailyQuestion.findMany({
            where: { scheduledFor: { gte: utcDayStart() } },
            select: { scheduledFor: true },
            take: 400,
          });
          const takenSet = new Set(taken.map((r: any) => r.scheduledFor.getTime()));
          scheduledFor = new Date(utcDayStart().getTime() + DAY_MS);
          while (takenSet.has(scheduledFor.getTime())) {
            scheduledFor = new Date(scheduledFor.getTime() + DAY_MS);
          }
        }
        const question = await db(c).dailyQuestion.create({
          data: {
            text: proposal.text,
            scheduledFor,
            isActive: true,
            createdById: me(c),
          },
        });
        scheduledQuestionId = question.id;
      }

      const row = await db(c).dailyQuestionProposal.update({
        where: { id: proposal.id },
        data: {
          status: input.decision,
          reviewedById: me(c),
          reviewNote: input.note ?? null,
          scheduledQuestionId,
          reviewedAt: new Date(),
        },
      });
      await notify(c, proposal.authorId, "proposal_reviewed", {
        proposalId: proposal.id,
        decision: input.decision,
        scheduledFor: scheduledFor?.toISOString() ?? null,
      });
      return {
        id: row.id,
        status: row.status,
        scheduledFor: scheduledFor?.toISOString() ?? null,
      };
    }),

  /* ---------------------------------------------------------------- */
  /* Common Ground 2.0                                                 */
  /* ---------------------------------------------------------------- */
  interestCatalog2: protectedProcedure.query(() => ({
    base: [...INTEREST_SLUGS],
    extra: [...EXTRA_INTEREST_SLUGS],
    all: [...ALL_INTEREST_SLUGS],
    max: MAX_INTERESTS_V2,
  })),

  myInterests2: protectedProcedure.query(
    async ({
      ctx,
    }): Promise<{ slugs: string[]; custom: Array<{ id: string; label: string; slug: string }> }> => {
    const c = ctx as Ctx;
    const [slugs, custom] = await Promise.all([
      mySlugs(c, me(c)),
      db(c)
        .customInterest.findMany({
          where: { ownerId: me(c) },
          orderBy: { createdAt: "asc" },
        })
        .catch(() => []),
    ]);
    return {
      slugs,
        custom: custom.map((r: any) => ({ id: r.id, label: r.label, slug: r.slug })),
      };
    },
  ),

  setMyInterests2: protectedProcedure
    .input(z.object({ slugs: z.array(z.string().trim().max(48)).max(MAX_INTERESTS_V2) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const { base, extra, invalid } = splitInterestSelection(input.slugs);
      if (invalid.length) throw badRequest(`Unknown interests: ${invalid.join(", ")}`);
      // Base slugs: UserInterest.slug references Interest.slug.
      for (const slug of base) {
        await db(c).interest.upsert({ where: { slug }, create: { slug }, update: {} });
      }
      await db(c).userInterest.deleteMany({
        where: { userId: me(c), slug: { in: [...INTEREST_SLUGS] } },
      });
      if (base.length) {
        await db(c).userInterest.createMany({
          data: base.map((slug) => ({ userId: me(c), slug })),
        });
      }
      await db(c).userInterestExt.deleteMany({ where: { userId: me(c) } });
      if (extra.length) {
        await db(c).userInterestExt.createMany({
          data: extra.map((slug) => ({ userId: me(c), slug })),
        });
      }
      return { slugs: [...base, ...extra] };
    }),

  addCustomInterest: protectedProcedure
    .input(z.object({ label: z.string().trim().min(2).max(48) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const slug = slugifyCustomInterest(input.label);
      if (slug.length < 2) throw badRequest("Interest name is too short");
      if (ALL_INTEREST_SLUGS.includes(slug)) {
        throw badRequest("This interest is already in the catalog");
      }
      const count = await db(c).customInterest.count({ where: { ownerId: me(c) } });
      if (count >= MAX_CUSTOM_INTERESTS) {
        throw badRequest(`At most ${MAX_CUSTOM_INTERESTS} custom interests`);
      }
      const row = await db(c).customInterest.upsert({
        where: { ownerId_slug: { ownerId: me(c), slug } },
        create: { ownerId: me(c), label: input.label, slug },
        update: { label: input.label },
      });
      return { id: row.id, label: row.label, slug: row.slug };
    }),

  removeCustomInterest: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const result = await db(ctx as Ctx).customInterest.deleteMany({
        where: { id: input.id, ownerId: me(ctx as Ctx) },
      });
      return { deleted: result.count > 0 };
    }),

  commonGround2: protectedProcedure.query(
    async ({
      ctx,
    }): Promise<{
      people: Array<{
        user: UniquePersonDTO;
        shared: string[];
        sharedCustom: string[];
        score: number;
        starters: ConversationStarter[];
      }>;
      needsInterests: boolean;
      hiddenFromMatches: boolean;
    }> => {
    const c = ctx as Ctx;
    const viewer = me(c);
    const [mine, myCustom, exclusions, myPrefs] = await Promise.all([
      mySlugs(c, viewer),
      db(c)
        .customInterest.findMany({ where: { ownerId: viewer } })
        .catch(() => []),
      viewerExclusions(db(c), viewer),
      getPrefs(c, viewer),
    ]);
    const myCustomSlugs = myCustom.map((r: any) => r.slug);
    if (!mine.length && !myCustomSlugs.length) {
      return { people: [], needsInterests: true, hiddenFromMatches: myPrefs.hideFromMatches };
    }
    const excluded = [viewer, ...exclusions.authorIds];
    const [baseRows, extraRows, customRows] = await Promise.all([
      mine.length
        ? db(c).userInterest.findMany({
            where: { slug: { in: mine }, userId: { notIn: excluded } },
            select: { userId: true, slug: true },
            take: 3000,
          })
        : [],
      mine.length
        ? db(c)
            .userInterestExt.findMany({
              where: { slug: { in: mine }, userId: { notIn: excluded } },
              select: { userId: true, slug: true },
              take: 3000,
            })
            .catch(() => [])
        : [],
      myCustomSlugs.length
        ? db(c)
            .customInterest.findMany({
              where: { slug: { in: myCustomSlugs }, ownerId: { notIn: excluded } },
              select: { ownerId: true, slug: true, label: true },
              take: 1000,
            })
            .catch(() => [])
        : [],
    ]);

    const sharedByUser = new Map<string, Set<string>>();
    for (const row of [...baseRows, ...extraRows]) {
      const set = sharedByUser.get(row.userId) ?? new Set<string>();
      set.add(row.slug);
      sharedByUser.set(row.userId, set);
    }
    const customByUser = new Map<string, string[]>();
    for (const row of customRows) {
      const list = customByUser.get(row.ownerId) ?? [];
      if (!list.includes(row.label)) list.push(row.label);
      customByUser.set(row.ownerId, list);
      if (!sharedByUser.has(row.ownerId)) sharedByUser.set(row.ownerId, new Set());
    }

    const candidateIds = [...sharedByUser.keys()].slice(0, 300);
    if (!candidateIds.length) {
      return { people: [], needsInterests: false, hiddenFromMatches: myPrefs.hideFromMatches };
    }
    const [candidateBase, candidateExtra, candidateUsers, candidatePrefs] = await Promise.all([
      db(c).userInterest.findMany({
        where: { userId: { in: candidateIds } },
        select: { userId: true, slug: true },
      }),
      db(c)
        .userInterestExt.findMany({
          where: { userId: { in: candidateIds } },
          select: { userId: true, slug: true },
        })
        .catch(() => []),
      db(c).user.findMany({
        where: { id: { in: candidateIds } },
        select: { ...userSelect, bio: true },
      }),
      db(c)
        .userUniquePrefs.findMany({
          where: { userId: { in: candidateIds } },
          select: { userId: true, hideFromMatches: true, interestsVisibility: true },
        })
        .catch(() => []),
    ]);
    const totalByUser = new Map<string, number>();
    for (const row of [...candidateBase, ...candidateExtra]) {
      totalByUser.set(row.userId, (totalByUser.get(row.userId) ?? 0) + 1);
    }
    const prefsByUser = new Map<string, any>(candidatePrefs.map((r: any) => [r.userId, r]));
    const userById = new Map(candidateUsers.map((u: any) => [u.id, u]));

    const people = candidateIds
      .map((userId) => {
        const prefs = prefsByUser.get(userId);
        // Visibility rules: hidden or "nobody" never matches; "followers"
        // matches only viewers who already follow that person.
        if (prefs?.hideFromMatches) return null;
        if (prefs?.interestsVisibility === "nobody") return null;
        if (
          prefs?.interestsVisibility === "followers" &&
          !exclusions.followingIds.includes(userId)
        ) {
          return null;
        }
        const shared = ALL_INTEREST_SLUGS.filter((slug) => sharedByUser.get(userId)?.has(slug));
        const sharedCustom = customByUser.get(userId) ?? [];
        const score = matchScoreV2({
          mySlugCount: mine.length,
          theirSlugCount: totalByUser.get(userId) ?? shared.length,
          sharedSlugCount: shared.length,
          sharedCustomCount: sharedCustom.length,
        });
        const candidate = userById.get(userId);
        if (!candidate) return null;
        return {
          user: personDTO(candidate, exclusions.followingIds, viewer)!,
          shared,
          sharedCustom,
          score,
          starters: conversationStarters(shared, sharedCustom, 3),
        };
      })
      .filter((p): p is NonNullable<typeof p> => Boolean(p?.user))
      .sort((a, b) => b.score - a.score)
      .slice(0, 20);

      return { people, needsInterests: false, hiddenFromMatches: myPrefs.hideFromMatches };
    },
  ),

  /* Common goals */
  listGoals: protectedProcedure
    .input(
      z
        .object({
          interestSlug: z.string().trim().max(48).optional(),
          mineOnly: z.boolean().default(false),
        })
        .optional(),
    )
    .query(async ({ ctx, input }): Promise<GoalDTO[]> => {
      const c = ctx as Ctx;
      const myMemberships = await db(c)
        .commonGoalMember.findMany({ where: { userId: me(c) }, select: { goalId: true } })
        .catch(() => []);
      const myGoalIds = new Set(myMemberships.map((r: any) => r.goalId));
      const goals = await db(c)
        .commonGoal.findMany({
          where: {
            ...(input?.interestSlug ? { interestSlug: input.interestSlug } : {}),
            OR: [{ isPublic: true }, { creatorId: me(c) }, { id: { in: [...myGoalIds] } }],
          },
          orderBy: { createdAt: "desc" },
          take: 60,
          include: { members: { select: { userId: true }, take: 200 } },
        })
        .catch(() => []);
      const filtered = input?.mineOnly
        ? goals.filter((g: any) => myGoalIds.has(g.id) || g.creatorId === me(c))
        : goals;
      const users = await usersById(
        c,
        filtered.map((g: any) => g.creatorId),
      );
      return filtered.map((g: any) => ({
        id: g.id,
        title: g.title,
        description: g.description,
        interestSlug: g.interestSlug,
        targetDate: g.targetDate?.toISOString() ?? null,
        isPublic: g.isPublic,
        memberCount: g.members.length,
        joined: myGoalIds.has(g.id),
        isCreator: g.creatorId === me(c),
        creator: personDTO(users.get(g.creatorId)),
        createdAt: g.createdAt.toISOString(),
      }));
    }),

  createGoal: protectedProcedure
    .input(
      z.object({
        title: z.string().trim().min(3).max(120),
        description: z.string().trim().max(600).optional(),
        interestSlug: z.string().trim().max(48).optional(),
        targetDate: z.string().datetime().optional(),
        isPublic: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      if (input.interestSlug && !ALL_INTEREST_SLUGS.includes(input.interestSlug)) {
        throw badRequest("Unknown interest");
      }
      const goal = await db(c).commonGoal.create({
        data: {
          creatorId: me(c),
          title: input.title,
          description: input.description ?? null,
          interestSlug: input.interestSlug ?? null,
          targetDate: input.targetDate ? new Date(input.targetDate) : null,
          isPublic: input.isPublic,
          members: { create: { userId: me(c) } },
        },
      });
      return { id: goal.id };
    }),

  joinGoal: protectedProcedure
    .input(z.object({ goalId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const goal = await db(c).commonGoal.findUnique({ where: { id: input.goalId } });
      if (!goal) throw notFound("Goal not found");
      if (!goal.isPublic && goal.creatorId !== me(c)) throw forbidden("This goal is private");
      await db(c).commonGoalMember.upsert({
        where: { goalId_userId: { goalId: goal.id, userId: me(c) } },
        create: { goalId: goal.id, userId: me(c) },
        update: {},
      });
      await notify(c, goal.creatorId, "goal_joined", { goalId: goal.id, actorId: me(c) });
      return { joined: true };
    }),

  leaveGoal: protectedProcedure
    .input(z.object({ goalId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const result = await db(ctx as Ctx).commonGoalMember.deleteMany({
        where: { goalId: input.goalId, userId: me(ctx as Ctx) },
      });
      return { left: result.count > 0 };
    }),

  deleteGoal: protectedProcedure
    .input(z.object({ goalId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const goal = await db(c).commonGoal.findUnique({ where: { id: input.goalId } });
      if (!goal) throw notFound("Goal not found");
      if (goal.creatorId !== me(c)) throw forbidden("Only the creator can delete this goal");
      await db(c).commonGoal.delete({ where: { id: goal.id } });
      return { deleted: true };
    }),

  /* ---------------------------------------------------------------- */
  /* Common Projects                                                   */
  /* ---------------------------------------------------------------- */
  listProjects: protectedProcedure
    .input(
      z
        .object({
          query: z.string().trim().max(80).optional(),
          skill: z.string().trim().max(40).optional(),
          lookingOnly: z.boolean().default(false),
          mineOnly: z.boolean().default(false),
        })
        .optional(),
    )
    .query(async ({ ctx, input }): Promise<ProjectListDTO[]> => {
      const c = ctx as Ctx;
      const memberships = await db(c)
        .projectMember.findMany({ where: { userId: me(c) }, select: { projectId: true } })
        .catch(() => []);
      const myIds = memberships.map((r: any) => r.projectId);
      const projects = await db(c)
        .project.findMany({
          where: {
            ...(input?.mineOnly
              ? { id: { in: myIds } }
              : { OR: [{ isPublic: true }, { id: { in: myIds } }] }),
            ...(input?.lookingOnly ? { lookingFor: true, status: { in: ["open", "active"] } } : {}),
            ...(input?.query
              ? {
                  OR: [
                    { title: { contains: input.query, mode: "insensitive" } },
                    { description: { contains: input.query, mode: "insensitive" } },
                  ],
                }
              : {}),
          },
          orderBy: { updatedAt: "desc" },
          take: 80,
          include: {
            members: { select: { userId: true } },
            _count: { select: { tasks: true, applications: true } },
          },
        })
        .catch(() => []);
      const skill = input?.skill?.toLowerCase();
      const filtered = skill
        ? projects.filter((p: any) =>
            (p.skills as string[]).some((s) => s.toLowerCase().includes(skill)),
          )
        : projects;
      const users = await usersById(
        c,
        filtered.map((p: any) => p.ownerId),
      );
      const mySet = new Set(myIds);
      return filtered.map((p: any) => ({
        id: p.id,
        title: p.title,
        description: p.description,
        skills: p.skills,
        status: p.status,
        isPublic: p.isPublic,
        lookingFor: p.lookingFor,
        coverUrl: p.coverUrl,
        memberCount: p.members.length,
        taskCount: p._count.tasks,
        isMember: mySet.has(p.id),
        owner: personDTO(users.get(p.ownerId)),
        updatedAt: p.updatedAt.toISOString(),
        createdAt: p.createdAt.toISOString(),
      }));
    }),

  createProject: protectedProcedure
    .input(
      z.object({
        title: z.string().trim().min(3).max(120),
        description: z.string().trim().max(2000).optional(),
        skills: z.array(z.string().trim().max(40)).max(12).default([]),
        isPublic: z.boolean().default(true),
        lookingFor: z.boolean().default(true),
        coverUrl: urlSchema.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const project = await db(c).project.create({
        data: {
          ownerId: me(c),
          title: input.title,
          description: input.description ?? null,
          skills: normalizeSkills(input.skills),
          isPublic: input.isPublic,
          lookingFor: input.lookingFor,
          coverUrl: input.coverUrl ?? null,
          members: { create: { userId: me(c), role: "owner" } },
        },
      });
      return { id: project.id };
    }),

  projectDetail: protectedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .query(async ({ ctx, input }): Promise<ProjectDetailDTO> => {
      const c = ctx as Ctx;
      const project = await db(c).project.findUnique({
        where: { id: input.projectId },
        include: {
          members: { orderBy: { joinedAt: "asc" } },
          tasks: { orderBy: [{ column: "asc" }, { position: "asc" }, { createdAt: "asc" }] },
          updates: { orderBy: { createdAt: "desc" }, take: 50 },
          files: { orderBy: { createdAt: "desc" }, take: 100 },
          applications: { orderBy: { createdAt: "desc" }, take: 100 },
        },
      });
      if (!project) throw notFound("Project not found");
      const myMembership = project.members.find((m: any) => m.userId === me(c));
      const isMember = Boolean(myMembership);
      if (!project.isPublic && !isMember) throw forbidden("This project is private");
      const manager = canManageProject(myMembership?.role);
      const myApplication =
        project.applications.find((a: any) => a.userId === me(c)) ?? null;

      const userIds = [
        project.ownerId,
        ...project.members.map((m: any) => m.userId),
        ...project.updates.map((u: any) => u.authorId),
        ...(manager ? project.applications.map((a: any) => a.userId) : []),
        ...project.tasks.map((t: any) => t.assigneeId).filter(Boolean),
      ];
      const users = await usersById(c, userIds);
      const visibleUpdates = isMember
        ? project.updates
        : project.updates.filter((u: any) => u.isPublic);

      return {
        id: project.id,
        title: project.title,
        description: project.description,
        skills: project.skills,
        status: project.status,
        isPublic: project.isPublic,
        lookingFor: project.lookingFor,
        coverUrl: project.coverUrl,
        conversationId: isMember ? project.conversationId : null,
        owner: personDTO(users.get(project.ownerId)),
        myRole: myMembership?.role ?? null,
        isMember,
        canManage: manager,
        members: project.members.map((m: any) => ({
          user: personDTO(users.get(m.userId)),
          role: m.role,
          joinedAt: m.joinedAt.toISOString(),
        })),
        tasks: isMember
          ? project.tasks.map((t: any) => ({
              id: t.id,
              title: t.title,
              description: t.description,
              column: t.column,
              assignee: t.assigneeId ? personDTO(users.get(t.assigneeId)) : null,
              createdById: t.createdById,
              dueAt: t.dueAt?.toISOString() ?? null,
              createdAt: t.createdAt.toISOString(),
            }))
          : [],
        updates: visibleUpdates.map((u: any) => ({
          id: u.id,
          title: u.title,
          body: u.body,
          mediaUrl: u.mediaUrl,
          linkUrl: u.linkUrl,
          isPublic: u.isPublic,
          author: personDTO(users.get(u.authorId)),
          createdAt: u.createdAt.toISOString(),
        })),
        files: isMember
          ? project.files.map((f: any) => ({
              id: f.id,
              name: f.name,
              url: f.url,
              kind: f.kind,
              addedById: f.addedById,
              createdAt: f.createdAt.toISOString(),
            }))
          : [],
        applications: manager
          ? project.applications.map((a: any) => ({
              id: a.id,
              message: a.message,
              skills: a.skills,
              status: a.status,
              applicant: personDTO(users.get(a.userId)),
              createdAt: a.createdAt.toISOString(),
            }))
          : [],
        myApplication: myApplication
          ? { id: myApplication.id, status: myApplication.status }
          : null,
        createdAt: project.createdAt.toISOString(),
        updatedAt: project.updatedAt.toISOString(),
      };
    }),

  updateProject: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        title: z.string().trim().min(3).max(120).optional(),
        description: z.string().trim().max(2000).nullable().optional(),
        skills: z.array(z.string().trim().max(40)).max(12).optional(),
        status: z.enum(PROJECT_STATUSES).optional(),
        isPublic: z.boolean().optional(),
        lookingFor: z.boolean().optional(),
        coverUrl: urlSchema.nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const { projectId, skills, ...rest } = input;
      await requireProjectRole(c, projectId, true);
      const project = await db(c).project.update({
        where: { id: projectId },
        data: { ...rest, ...(skills ? { skills: normalizeSkills(skills) } : {}) },
      });
      return { id: project.id, status: project.status };
    }),

  deleteProject: protectedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const project = await db(c).project.findUnique({ where: { id: input.projectId } });
      if (!project) throw notFound("Project not found");
      if (project.ownerId !== me(c)) throw forbidden("Only the owner can delete this project");
      await db(c).project.delete({ where: { id: project.id } });
      return { deleted: true };
    }),

  applyToProject: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        message: z.string().trim().min(3).max(1000),
        skills: z.array(z.string().trim().max(40)).max(12).default([]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const project = await db(c).project.findUnique({ where: { id: input.projectId } });
      if (!project) throw notFound("Project not found");
      if (!project.isPublic) throw forbidden("This project is private");
      if (!project.lookingFor || project.status === "done" || project.status === "archived") {
        throw badRequest("This project is not looking for collaborators");
      }
      const member = await db(c).projectMember.findUnique({
        where: { projectId_userId: { projectId: project.id, userId: me(c) } },
      });
      if (member) throw badRequest("You are already a member");
      if (await blockedEitherWay(c, me(c), project.ownerId)) throw forbidden("Blocked");
      const row = await db(c).projectApplication.upsert({
        where: { projectId_userId: { projectId: project.id, userId: me(c) } },
        create: {
          projectId: project.id,
          userId: me(c),
          message: input.message,
          skills: normalizeSkills(input.skills),
        },
        update: {
          message: input.message,
          skills: normalizeSkills(input.skills),
          status: "pending",
          decidedById: null,
          decidedAt: null,
        },
      });
      const managers = await db(c).projectMember.findMany({
        where: { projectId: project.id, role: { in: ["owner", "admin"] } },
        select: { userId: true },
      });
      for (const m of managers) {
        await notify(c, m.userId, "project_application", {
          projectId: project.id,
          actorId: me(c),
        });
      }
      return { id: row.id, status: row.status };
    }),

  reviewApplication: protectedProcedure
    .input(
      z.object({
        applicationId: z.string().min(1),
        decision: z.enum(["accepted", "rejected"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const application = await db(c).projectApplication.findUnique({
        where: { id: input.applicationId },
        include: { project: true },
      });
      if (!application) throw notFound("Application not found");
      await requireProjectRole(c, application.projectId, true);
      if (application.status !== "pending") throw badRequest("Application already decided");
      const row = await db(c).projectApplication.update({
        where: { id: application.id },
        data: { status: input.decision, decidedById: me(c), decidedAt: new Date() },
      });
      if (input.decision === "accepted") {
        await db(c).projectMember.upsert({
          where: {
            projectId_userId: { projectId: application.projectId, userId: application.userId },
          },
          create: { projectId: application.projectId, userId: application.userId, role: "member" },
          update: {},
        });
        // A project application is not consent to enter its private chat.
        // Each project member opts in separately using Open project chat.
        await notify(c, application.userId, "project_accepted", {
          projectId: application.projectId,
        });
      }
      return { id: row.id, status: row.status };
    }),

  setMemberRole: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        userId: z.string().min(1),
        role: z.enum(["admin", "member"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const project = await db(c).project.findUnique({ where: { id: input.projectId } });
      if (!project) throw notFound("Project not found");
      if (project.ownerId !== me(c)) throw forbidden("Only the owner can change roles");
      if (input.userId === project.ownerId) throw badRequest("The owner keeps the owner role");
      const result = await db(c).projectMember.updateMany({
        where: { projectId: input.projectId, userId: input.userId },
        data: { role: input.role },
      });
      if (!result.count) throw notFound("Member not found");
      return { role: input.role };
    }),

  removeMember: protectedProcedure
    .input(z.object({ projectId: z.string().min(1), userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      return db(c).$transaction(async (tx: any) => {
        await lockProject(tx, input.projectId);
        const project = await tx.project.findUnique({ where: { id: input.projectId } });
        if (!project) throw notFound("Project not found");
        await requireProjectRole({ ...c, db: tx }, input.projectId, true);
        if (input.userId === project.ownerId) throw badRequest("The owner cannot be removed");
        const result = await tx.projectMember.deleteMany({
          where: { projectId: input.projectId, userId: input.userId },
        });
        if (project.conversationId && result.count) {
          await tx.conversationParticipant.updateMany({
            where: { conversationId: project.conversationId, userId: input.userId },
            data: { status: "removed", role: "member", leftAt: new Date() },
          });
        }
        return { removed: result.count > 0 };
      });
    }),

  leaveProject: protectedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      return db(c).$transaction(async (tx: any) => {
        await lockProject(tx, input.projectId);
        const project = await tx.project.findUnique({ where: { id: input.projectId } });
        if (!project) throw notFound("Project not found");
        if (project.ownerId === me(c)) {
          throw badRequest("The owner cannot leave; delete the project instead");
        }
        const result = await tx.projectMember.deleteMany({
          where: { projectId: input.projectId, userId: me(c) },
        });
        if (project.conversationId && result.count) {
          await tx.conversationParticipant.updateMany({
            where: { conversationId: project.conversationId, userId: me(c), status: { not: "removed" } },
            data: { status: "left", role: "member", leftAt: new Date() },
          });
        }
        return { left: result.count > 0 };
      });
    }),

  createTask: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        title: z.string().trim().min(1).max(160),
        description: z.string().trim().max(1000).optional(),
        column: z.enum(PROJECT_COLUMNS).default("todo"),
        assigneeId: z.string().min(1).nullable().optional(),
        dueAt: z.string().datetime().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await requireProjectRole(c, input.projectId, false);
      if (input.assigneeId) await requireProjectMember(c, input.projectId, input.assigneeId);
      const last = await db(c).projectTask.findFirst({
        where: { projectId: input.projectId, column: input.column },
        orderBy: { position: "desc" },
        select: { position: true },
      });
      const task = await db(c).projectTask.create({
        data: {
          projectId: input.projectId,
          title: input.title,
          description: input.description ?? null,
          column: input.column,
          assigneeId: input.assigneeId ?? null,
          createdById: me(c),
          position: (last?.position ?? -1) + 1,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
        },
      });
      return { id: task.id };
    }),

  updateTask: protectedProcedure
    .input(
      z.object({
        taskId: z.string().min(1),
        title: z.string().trim().min(1).max(160).optional(),
        description: z.string().trim().max(1000).nullable().optional(),
        column: z.enum(PROJECT_COLUMNS).optional(),
        assigneeId: z.string().min(1).nullable().optional(),
        dueAt: z.string().datetime().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const task = await db(c).projectTask.findUnique({ where: { id: input.taskId } });
      if (!task) throw notFound("Task not found");
      await requireProjectRole(c, task.projectId, false);
      if (input.assigneeId) await requireProjectMember(c, task.projectId, input.assigneeId);
      const { taskId, dueAt, ...rest } = input;
      const row = await db(c).projectTask.update({
        where: { id: taskId },
        data: { ...rest, ...(dueAt !== undefined ? { dueAt: dueAt ? new Date(dueAt) : null } : {}) },
      });
      return { id: row.id, column: row.column };
    }),

  deleteTask: protectedProcedure
    .input(z.object({ taskId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const task = await db(c).projectTask.findUnique({ where: { id: input.taskId } });
      if (!task) throw notFound("Task not found");
      const role = await requireProjectRole(c, task.projectId, false);
      if (task.createdById !== me(c) && !canManageProject(role)) {
        throw forbidden("Only the task creator or a project manager can delete it");
      }
      await db(c).projectTask.delete({ where: { id: task.id } });
      return { deleted: true };
    }),

  postProjectUpdate: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        title: z.string().trim().max(160).optional(),
        body: z.string().trim().min(1).max(4000),
        mediaUrl: urlSchema.optional(),
        linkUrl: urlSchema.optional(),
        isPublic: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await requireProjectRole(c, input.projectId, false);
      const row = await db(c).projectUpdate.create({
        data: {
          projectId: input.projectId,
          authorId: me(c),
          title: input.title ?? null,
          body: input.body,
          mediaUrl: input.mediaUrl ?? null,
          linkUrl: input.linkUrl ?? null,
          isPublic: input.isPublic,
        },
      });
      await db(c).project.update({
        where: { id: input.projectId },
        data: { updatedAt: new Date() },
      });
      return { id: row.id };
    }),

  addProjectFile: protectedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        name: z.string().trim().min(1).max(160),
        url: urlSchema,
        kind: z.enum(["link", "image", "file"]).default("link"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await requireProjectRole(c, input.projectId, false);
      const row = await db(c).projectFile.create({
        data: { ...input, addedById: me(c) },
      });
      return { id: row.id };
    }),

  removeProjectFile: protectedProcedure
    .input(z.object({ fileId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const file = await db(c).projectFile.findUnique({ where: { id: input.fileId } });
      if (!file) throw notFound("File not found");
      const role = await requireProjectRole(c, file.projectId, false);
      if (file.addedById !== me(c) && !canManageProject(role)) throw forbidden();
      await db(c).projectFile.delete({ where: { id: file.id } });
      return { deleted: true };
    }),

  /** Explicit self-join; project membership alone is not consent to a chat. */
  ensureProjectChat: protectedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }): Promise<{ conversationId: string; created: boolean }> => {
      const c = ctx as Ctx;
      const viewerId = me(c);
      return db(c).$transaction(async (tx: any) => {
        await lockProject(tx, input.projectId);
        const project = await tx.project.findUnique({ where: { id: input.projectId } });
        if (!project) throw notFound("Project not found");
        await requireProjectRole({ ...c, db: tx }, project.id, false);
        if (viewerId !== project.ownerId && await blockedEitherWay({ ...c, db: tx }, viewerId, project.ownerId)) {
          throw forbidden();
        }
        const existing = project.conversationId ? await tx.conversation.findUnique({
          where: { id: project.conversationId }, select: { id: true, type: true },
        }) : null;
        if (existing) {
          if (existing.type !== "group") throw forbidden();
          const blocks = await tx.$queryRaw`
            SELECT 1 FROM "blocked_user" b
            JOIN "conversation_participant" cp
              ON cp."conversationId" = ${existing.id} AND cp.status = 'active'
             AND ((b."blockerId" = ${viewerId} AND b."blockedId" = cp."userId")
               OR (b."blockedId" = ${viewerId} AND b."blockerId" = cp."userId"))
            LIMIT 1`;
          if (blocks.length) throw forbidden();
          const key = { conversationId: existing.id, userId: viewerId };
          const current = await tx.conversationParticipant.findUnique({ where: { conversationId_userId: key } });
          if (current?.status === "removed") throw forbidden("You were removed from this conversation");
          if (current?.status !== "active") {
            // New project owners obtain chat ownership only if it is vacant;
            // someone who left cannot reclaim an elevated chat role.
            const role = !current && viewerId === project.ownerId &&
              !(await tx.conversationParticipant.findFirst({ where: { conversationId: existing.id, role: "owner", status: "active" } }))
              ? "owner" : "member";
            await tx.conversationParticipant.createMany({ data: [{ ...key, role, status: "active" }], skipDuplicates: true });
            await tx.conversationParticipant.updateMany({
              where: { ...key, status: { in: ["left", "invited", "request"] } },
              data: { status: "active", role: "member", leftAt: null, joinedAt: new Date() },
            });
            const confirmed = await tx.conversationParticipant.findUnique({ where: { conversationId_userId: key } });
            if (confirmed?.status !== "active") throw forbidden();
          }
          return { conversationId: existing.id, created: false };
        }
        const conversation = await tx.conversation.create({
          data: {
            type: "group", name: project.title.slice(0, 100),
            description: project.description?.slice(0, 500) ?? null,
            createdById: project.ownerId,
            ...(process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED === "true" ? {plaintextWritesClosed:true,secureConversation:{create:{}}} : {}),
            participants: { create: [{ userId: viewerId, role: viewerId === project.ownerId ? "owner" : "member", status: "active" }] },
          },
        });
        await tx.project.update({ where: { id: project.id }, data: { conversationId: conversation.id } });
        return { conversationId: conversation.id, created: true };
      });
    }),
  /* ---------------------------------------------------------------- */
  /* Time Capsule                                                      */
  /* ---------------------------------------------------------------- */
  createCapsule: protectedProcedure
    .input(
      z.object({
        title: z.string().trim().min(1).max(120),
        body: z.string().trim().min(1).max(10000),
        mediaUrls: z.array(urlSchema).max(10).default([]),
        audioUrl: urlSchema.optional(),
        // Private voice-note object key (chat presign purpose); stored
        // as-is in the audioUrl column and resolved to a presigned GET
        // on read. Preferred over audioUrl for private uploads.
        audioKey: z.string().trim().max(500).optional(),
        recipientIds: z.array(z.string().min(1)).min(1).max(20),
        opensAt: z.string().datetime(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const opensAt = new Date(input.opensAt);
      if (opensAt.getTime() <= Date.now()) {
        throw badRequest("The opening date must be in the future");
      }
      if (opensAt.getTime() > Date.now() + 50 * 365 * DAY_MS) {
        throw badRequest("The opening date is too far in the future");
      }
      const recipientIds = [...new Set(input.recipientIds)];
      const recipients = await db(c).user.findMany({
        where: { id: { in: recipientIds } },
        select: { id: true },
      });
      if (recipients.length !== recipientIds.length) {
        throw badRequest("Some recipients do not exist");
      }
      for (const recipientId of recipientIds) {
        if (recipientId !== me(c) && (await blockedEitherWay(c, me(c), recipientId))) {
          throw forbidden("You cannot send a capsule to a blocked user");
        }
      }
      const audio = input.audioKey ?? input.audioUrl ?? null;
      const capsule = await db(c).timeCapsule.create({
        data: {
          authorId: me(c),
          title: input.title,
          body: input.body,
          mediaUrls: input.mediaUrls.map((url) => normalizeCapsuleMedia(url, me(c))),
          audioUrl: audio ? normalizeCapsuleMedia(audio, me(c)) : null,
          opensAt,
          recipients: { create: recipientIds.map((userId) => ({ userId })) },
        },
      });
      // Beta 1: schedule the opening; the worker tick also sweeps due
      // capsules inline, and the lazy read path remains a safety net.
      await enqueueJob(db(c), {
        type: "capsule-open",
        runAt: opensAt,
        dedupeKey: `capsule-open:${capsule.id}`,
        payload: { capsuleId: capsule.id },
      }).catch(() => undefined);
      return { id: capsule.id, opensAt: capsule.opensAt.toISOString() };
    }),

  myCapsules: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    const [sent, receivedRows] = await Promise.all([
      db(c).timeCapsule.findMany({
        where: { authorId: me(c) },
        include: { recipients: true },
        orderBy: { opensAt: "asc" },
        take: 100,
      }),
      db(c).capsuleRecipient.findMany({
        where: { userId: me(c) },
        include: { capsule: { include: { recipients: true } } },
        take: 100,
      }),
    ]);
    const received = receivedRows
      .map((r: any) => r.capsule)
      .filter((capsule: any) => capsule.authorId !== me(c));
    const all = [...sent, ...received];
    await lazyOpenCapsules(c, all);
    const users = await usersById(
      c,
      all.flatMap((capsule: any) => [
        capsule.authorId,
        ...capsule.recipients.map((r: any) => r.userId),
      ]),
    );
    const resolvedMedia = await resolveCapsuleMedia(all);
    const shape = (capsule: any) => ({
      ...capsuleDTO(
        capsule,
        me(c),
        capsule.recipients.map((r: any) => r.userId),
        new Date(),
        resolvedMedia,
      ),
      author: personDTO(users.get(capsule.authorId)),
      recipients: capsule.recipients.map((r: any) => personDTO(users.get(r.userId))),
      seen: Boolean(
        capsule.recipients.find((r: any) => r.userId === me(c))?.openedSeenAt,
      ),
    });
    return {
      sent: sent.map(shape),
      received: received.map(shape),
    };
  }),

  capsuleDetail: protectedProcedure
    .input(z.object({ capsuleId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const capsule = await db(c).timeCapsule.findUnique({
        where: { id: input.capsuleId },
        include: { recipients: true },
      });
      if (!capsule) throw notFound("Capsule not found");
      const recipientIds = capsule.recipients.map((r: any) => r.userId);
      if (capsule.authorId !== me(c) && !recipientIds.includes(me(c))) {
        throw forbidden("This capsule is not addressed to you");
      }
      await lazyOpenCapsules(c, [capsule]);
      const users = await usersById(c, [capsule.authorId, ...recipientIds]);
      const resolvedMedia = await resolveCapsuleMedia([capsule]);
      return {
        ...capsuleDTO(capsule, me(c), recipientIds, new Date(), resolvedMedia),
        author: personDTO(users.get(capsule.authorId)),
        recipients: recipientIds.map((id: string) => personDTO(users.get(id))),
      };
    }),

  markCapsuleSeen: protectedProcedure
    .input(z.object({ capsuleId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const capsule = await db(c).timeCapsule.findUnique({
        where: { id: input.capsuleId },
        select: { opensAt: true },
      });
      if (!capsule) throw notFound("Capsule not found");
      if (!isCapsuleOpen(capsule)) throw badRequest("This capsule is still sealed");
      const result = await db(c).capsuleRecipient.updateMany({
        where: { capsuleId: input.capsuleId, userId: me(c) },
        data: { openedSeenAt: new Date() },
      });
      return { seen: result.count > 0 };
    }),

  deleteCapsule: protectedProcedure
    .input(z.object({ capsuleId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const capsule = await db(c).timeCapsule.findUnique({
        where: { id: input.capsuleId },
        select: { authorId: true },
      });
      if (!capsule) throw notFound("Capsule not found");
      if (capsule.authorId !== me(c)) throw forbidden("Only the author can delete a capsule");
      await db(c).timeCapsule.delete({ where: { id: input.capsuleId } });
      return { deleted: true };
    }),

  /* ---------------------------------------------------------------- */
  /* Ask Me                                                            */
  /* ---------------------------------------------------------------- */
  askUser: protectedProcedure
    .input(
      z.object({
        recipientId: z.string().min(1),
        question: z.string().trim().min(3).max(500),
        anonymous: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const recipient = await db(c).user.findUnique({
        where: { id: input.recipientId },
        select: { id: true },
      });
      if (!recipient) throw notFound("User not found");
      const [prefs, blocked, askerFollows, recipientFollows, recent] = await Promise.all([
        getPrefs(c, input.recipientId),
        blockedEitherWay(c, me(c), input.recipientId),
        db(c).follow.findUnique({
          where: {
            followerId_followingId: { followerId: me(c), followingId: input.recipientId },
          },
          select: { followerId: true },
        }),
        db(c).follow.findUnique({
          where: {
            followerId_followingId: { followerId: input.recipientId, followingId: me(c) },
          },
          select: { followerId: true },
        }),
        db(c).askQuestion.findMany({
          where: { askerId: me(c), createdAt: { gte: new Date(Date.now() - DAY_MS) } },
          select: { createdAt: true, recipientId: true },
        }),
      ]);
      const check = canAsk({
        isSelf: input.recipientId === me(c),
        blockedEitherWay: blocked,
        who: prefs.askWho as AskWho,
        allowAnonymous: prefs.askAllowAnonymous,
        anonymous: input.anonymous,
        askerFollowsRecipient: Boolean(askerFollows),
        recipientFollowsAsker: Boolean(recipientFollows),
      });
      if (!check.ok) {
        const messages: Record<string, string> = {
          self: "You cannot ask yourself",
          blocked: "You cannot ask this user",
          nobody: "This user does not accept questions",
          following: "Only people who follow this user can ask",
          friends: "Only mutual followers can ask this user",
          "anonymous-off": "This user does not accept anonymous questions",
        };
        throw forbidden(messages[check.reason]);
      }
      const now = new Date();
      if (
        rateLimitExceeded(recent.map((r: any) => r.createdAt), now, 20, DAY_MS) ||
        rateLimitExceeded(recent.map((r: any) => r.createdAt), now, 5, 60 * 60_000) ||
        rateLimitExceeded(
          recent.filter((r: any) => r.recipientId === input.recipientId).map((r: any) => r.createdAt),
          now,
          3,
          DAY_MS,
        )
      ) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many questions, try again later",
        });
      }
      const row = await db(c).askQuestion.create({
        data: {
          askerId: me(c),
          recipientId: input.recipientId,
          question: input.question,
          isAnonymous: input.anonymous,
        },
      });
      await notify(c, input.recipientId, "ask_received", { askId: row.id });
      return { id: row.id, status: row.status };
    }),

  myAskInbox: protectedProcedure.query(async ({ ctx }): Promise<AskDTO[]> => {
    const c = ctx as Ctx;
    const rows = await db(c).askQuestion.findMany({
      where: { recipientId: me(c), status: { in: ["pending", "answered", "hidden"] } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const users = await usersById(
      c,
      rows.filter((r: any) => !r.isAnonymous).map((r: any) => r.askerId),
    );
    return rows.map((r: any) => ({
      id: r.id,
      question: r.question,
      answer: r.answer,
      status: r.status,
      isAnonymous: r.isAnonymous,
      // Anonymous askers stay hidden from the recipient; askerId is only
      // exposed to staff via askModeration.
      asker: r.isAnonymous ? null : personDTO(users.get(r.askerId)),
      createdAt: r.createdAt.toISOString(),
      answeredAt: r.answeredAt?.toISOString() ?? null,
    }));
  }),

  answerAsk: protectedProcedure
    .input(z.object({ askId: z.string().min(1), answer: z.string().trim().min(1).max(2000) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const ask = await db(c).askQuestion.findUnique({ where: { id: input.askId } });
      if (!ask) throw notFound("Question not found");
      if (ask.recipientId !== me(c)) throw forbidden("Only the recipient can answer");
      if (ask.status !== "pending") throw badRequest("This question is no longer pending");
      const row = await db(c).askQuestion.update({
        where: { id: ask.id },
        data: { answer: input.answer, status: "answered", answeredAt: new Date() },
      });
      await notify(c, ask.askerId, "ask_answered", { askId: ask.id, actorId: me(c) });
      return { id: row.id, status: row.status };
    }),

  rejectAsk: protectedProcedure
    .input(z.object({ askId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const ask = await db(c).askQuestion.findUnique({ where: { id: input.askId } });
      if (!ask) throw notFound("Question not found");
      if (ask.recipientId !== me(c)) throw forbidden("Only the recipient can reject");
      if (ask.status !== "pending") throw badRequest("This question is no longer pending");
      await db(c).askQuestion.update({
        where: { id: ask.id },
        data: { status: "rejected" },
      });
      return { rejected: true };
    }),

  hideAsk: protectedProcedure
    .input(z.object({ askId: z.string().min(1), hidden: z.boolean().default(true) }))
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      const ask = await db(c).askQuestion.findUnique({ where: { id: input.askId } });
      if (!ask) throw notFound("Question not found");
      if (ask.recipientId !== me(c)) throw forbidden("Only the recipient can hide this");
      if (input.hidden && ask.status !== "answered") {
        throw badRequest("Only answered questions can be hidden");
      }
      if (!input.hidden && ask.status !== "hidden") {
        throw badRequest("This question is not hidden");
      }
      const row = await db(c).askQuestion.update({
        where: { id: ask.id },
        data: { status: input.hidden ? "hidden" : "answered" },
      });
      return { id: row.id, status: row.status };
    }),

  profileAsks: protectedProcedure
    .input(z.object({ userId: z.string().min(1), limit: z.number().int().min(1).max(50).default(20) }))
    .query(async ({ ctx, input }): Promise<ProfileAskDTO[]> => {
      const c = ctx as Ctx;
      const rows = await db(c).askQuestion.findMany({
        where: { recipientId: input.userId, status: "answered" },
        orderBy: { answeredAt: "desc" },
        take: input.limit,
      });
      const users = await usersById(
        c,
        rows.filter((r: any) => !r.isAnonymous).map((r: any) => r.askerId),
      );
      return rows.map((r: any) => ({
        id: r.id,
        question: r.question,
        answer: r.answer,
        isAnonymous: r.isAnonymous,
        asker: r.isAnonymous ? null : personDTO(users.get(r.askerId)),
        answeredAt: r.answeredAt?.toISOString() ?? null,
      }));
    }),

  mySentAsks: protectedProcedure.query(async ({ ctx }): Promise<SentAskDTO[]> => {
    const c = ctx as Ctx;
    const rows = await db(c).askQuestion.findMany({
      where: { askerId: me(c) },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const users = await usersById(
      c,
      rows.map((r: any) => r.recipientId),
    );
    return rows.map((r: any) => ({
      id: r.id,
      question: r.question,
      answer: r.status === "answered" ? r.answer : null,
      status: r.status,
      isAnonymous: r.isAnonymous,
      recipient: personDTO(users.get(r.recipientId)),
      createdAt: r.createdAt.toISOString(),
      answeredAt: r.answeredAt?.toISOString() ?? null,
    }));
  }),

  /** Staff moderation: reveals anonymous askers, can hide/delete asks. */
  askModeration: protectedProcedure.query(async ({ ctx }) => {
    const c = ctx as Ctx;
    await requireStaff(c);
    const rows = await db(c).askQuestion.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const users = await usersById(
      c,
      rows.flatMap((r: any) => [r.askerId, r.recipientId]),
    );
    return rows.map((r: any) => ({
      id: r.id,
      question: r.question,
      answer: r.answer,
      status: r.status,
      isAnonymous: r.isAnonymous,
      asker: personDTO(users.get(r.askerId)),
      recipient: personDTO(users.get(r.recipientId)),
      createdAt: r.createdAt.toISOString(),
    }));
  }),

  moderateAsk: protectedProcedure
    .input(
      z.object({
        askId: z.string().min(1),
        action: z.enum(["hide", "restore", "delete"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as Ctx;
      await requireStaff(c, { stepUp: true });
      const ask = await db(c).askQuestion.findUnique({ where: { id: input.askId } });
      if (!ask) throw notFound("Question not found");
      if (input.action === "delete") {
        await db(c).askQuestion.delete({ where: { id: ask.id } });
        return { id: ask.id, status: "deleted" };
      }
      const row = await db(c).askQuestion.update({
        where: { id: ask.id },
        data: { status: input.action === "hide" ? "hidden" : "answered" },
      });
      return { id: row.id, status: row.status };
    }),

  /* ---------------------------------------------------------------- */
  /* Unique notifications                                              */
  /* ---------------------------------------------------------------- */
  notifications: protectedProcedure.query(
    async ({
      ctx,
    }): Promise<{ unreadCount: number; items: UniqueNotificationDTO[] }> => {
    const c = ctx as Ctx;
    const [rows, unreadCount] = await Promise.all([
      db(c)
        .uniqueNotification.findMany({
          where: { userId: me(c) },
          orderBy: { createdAt: "desc" },
          take: 50,
        })
        .catch(() => []),
      db(c)
        .uniqueNotification.count({ where: { userId: me(c), readAt: null } })
        .catch(() => 0),
    ]);
    // Older persisted countdown notifications held labels and actor IDs.
    // These are only hints; an audience may have changed since delivery.
    const safeRows = rows.map((r: any) => r.kind === "story_countdown_ended" ? { ...r, payload: {} } : r);
    const actorIds = safeRows
      .map((r: any) => (r.payload as any)?.actorId)
      .filter((id: unknown): id is string => typeof id === "string");
    const users = await usersById(c, actorIds);
    return {
      unreadCount,
      items: safeRows.map((r: any) => ({
        id: r.id,
        kind: r.kind,
        payload: r.payload ?? {},
        actor: (r.payload as any)?.actorId
          ? personDTO(users.get((r.payload as any).actorId))
          : null,
        readAt: r.readAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
      };
    },
  ),

  markNotificationsRead: protectedProcedure.mutation(async ({ ctx }) => {
    const result = await db(ctx as Ctx)
      .uniqueNotification.updateMany({
        where: { userId: me(ctx as Ctx), readAt: null },
        data: { readAt: new Date() },
      })
      .catch(() => ({ count: 0 }));
    return { marked: result.count };
  }),
});

/* ------------------------------------------------------------------ */
/* Project + capsule helpers (hoisted function declarations)           */
/* ------------------------------------------------------------------ */

async function requireProjectMember(ctx: Ctx, projectId: string, userId: string) {
  const member = await db(ctx).projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
  });
  if (!member) throw badRequest("Assignee must be a project member");
  return member;
}

/** Sequence chat creation, explicit joins and departures on the same project. */
async function lockProject(tx: any, projectId: string) {
  await tx.$queryRaw`SELECT id FROM "project" WHERE id = ${projectId} FOR UPDATE`;
}

/** Returns the viewer's role; throws when not a member (or not manager). */
async function requireProjectRole(
  ctx: Ctx,
  projectId: string,
  managerOnly: boolean,
): Promise<string> {
  const member = await db(ctx).projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: me(ctx) } },
  });
  if (!member) throw forbidden("Project members only");
  if (managerOnly && !canManageProject(member.role)) {
    throw forbidden("Project owner or admin only");
  }
  return member.role;
}

/**
 * Lazy capsule opening safety net. Beta 1: the worker scheduler
 * (lib/worker openDueCapsules, inline each tick + capsule-open job)
 * opens capsules at opensAt and notifies author + recipients; this
 * read path only fires if the worker was down, sharing the same atomic
 * claim so nobody is notified twice. Content gating is in capsuleDTO.
 */
async function lazyOpenCapsules(ctx: Ctx, capsules: any[]) {
  const now = new Date();
  for (const capsule of capsules) {
    if (capsule.openedAt || !isCapsuleOpen(capsule, now)) continue;
    const claim = await db(ctx).timeCapsule.updateMany({
      where: { id: capsule.id, openedAt: null },
      data: { openedAt: now },
    });
    capsule.openedAt = now;
    if (!claim.count) continue;
    const recipientIds: string[] = (capsule.recipients ?? []).map((r: any) => r.userId);
    await db(ctx)
      .capsuleRecipient.updateMany({
        where: { capsuleId: capsule.id, notifiedAt: null },
        data: { notifiedAt: now },
      })
      .catch(() => undefined);
    for (const userId of new Set([capsule.authorId, ...recipientIds])) {
      await db(ctx)
        .uniqueNotification.create({
          data: { userId, kind: "capsule_opened", payload: { capsuleId: capsule.id } },
        })
        .catch(() => undefined);
    }
  }
}
