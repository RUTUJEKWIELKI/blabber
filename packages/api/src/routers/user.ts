import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { applyProfilePrivacy, fieldVisibleTo, normalizeFieldVisibility } from "../lib/account";
import { notify } from "../lib/notifications";
import { isUniqueViolation } from "../lib/prisma-errors";
import { isMissingTableError } from "../lib/social";
import { viewerExclusions } from "../lib/features";
import { parseSearchQuery, personMatchesSearch } from "../lib/search";

export const GENDERS = ["Female", "Male", "Non-binary", "Other", "Prefer not to say"] as const;

const usernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters")
  .max(20, "Username must be at most 20 characters")
  .regex(/^[a-zA-Z0-9_]+$/, "Use letters, numbers, or underscores only")
  .transform((value) => value.toLowerCase());

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .nullable()
    .optional()
    .transform((value) => (value === undefined ? undefined : value ? value : null));

const optionalDateOfBirth = z
  .union([z.string(), z.date()])
  .nullable()
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) return undefined;
    if (value === null || value === "") return null;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({ code: "custom", message: "Enter a valid date of birth" });
      return z.NEVER;
    }
    const now = new Date();
    const thirteenthBirthday = new Date(
      Date.UTC(date.getUTCFullYear() + 13, date.getUTCMonth(), date.getUTCDate()),
    );
    if (thirteenthBirthday > now) {
      ctx.addIssue({ code: "custom", message: "You must be at least 13 years old" });
      return z.NEVER;
    }
    if (date > now) {
      ctx.addIssue({ code: "custom", message: "Date of birth cannot be in the future" });
      return z.NEVER;
    }
    return date;
  });

const profileSelect = {
  id: true,
  name: true,
  email: true,
  image: true,
  username: true,
  dateOfBirth: true,
  gender: true,
  phoneNumber: true,
  country: true,
  city: true,
  website: true,
  isBusiness: true,
  bio: true,
  isPrivate: true,
  bannerStyle: true,
  bannerUrl: true,
  statusText: true,
  region: true,
  musicStatus: true,
  profileLinks: true,
  birthdayDay: true,
  birthdayMonth: true,
  showBirthday: true,
  createdAt: true,
  _count: {
    select: {
      posts: { where: { parentId: null, deletedAt: null, moderation: { is: null } } },
      followers: true,
      following: true,
    },
  },
} as const;

type ProfileRecord = any & {
  id: string;
  name: string;
  email: string;
  image: string | null;
  username: string | null;
  dateOfBirth: Date | null;
  gender: string | null;
  phoneNumber: string | null;
  country: string | null;
  city: string | null;
  website: string | null;
  isBusiness: boolean;
  bio: string | null;
  createdAt: Date;
  _count: { posts: number; followers: number; following: number };
};

function serializeProfile(
  user: ProfileRecord,
  viewerId: string | null,
  isFollowing: boolean,
) {
  const isSelf = viewerId === user.id;

  return {
    id: user.id,
    name: user.name,
    // Raw here on purpose: applyProfilePrivacy (the only path a
    // non-owner DTO takes) decides from the owner's email visibility
    // setting. Pre-nulling it made "everyone"/"followers" email
    // visibility silently never show, and hid the real gate.
    email: user.email,
    image: user.image,
    username: user.username,
    dateOfBirth: isSelf && user.dateOfBirth ? user.dateOfBirth.toISOString() : null,
    gender: isSelf ? user.gender : null,
    phoneNumber: isSelf ? user.phoneNumber : null,
    country: user.country,
    city: user.city,
    website: user.website,
    isBusiness: Boolean(user.isBusiness),
    bio: user.bio,
    joinedAt: user.createdAt.toISOString(),
    postCount: user._count.posts,
    followerCount: user._count.followers,
    followingCount: user._count.following,
    isSelf,
    isFollowing,
    isPrivate: Boolean(user.isPrivate),
    bannerStyle: user.bannerStyle ?? null,
    bannerUrl: user.bannerUrl ?? null,
    statusText: user.statusText ?? null,
    region: user.region ?? null,
    musicStatus: user.musicStatus ?? null,
    profileLinks: Array.isArray(user.profileLinks) ? user.profileLinks : [],
    birthday: user.showBirthday && user.birthdayDay && user.birthdayMonth ? { day: user.birthdayDay, month: user.birthdayMonth } : null,
    birthdayDay: isSelf ? user.birthdayDay ?? null : null,
    birthdayMonth: isSelf ? user.birthdayMonth ?? null : null,
    showBirthday: Boolean(user.showBirthday),
    followRequested: Boolean((user as any).followRequested),
    mutualFollowers: (user as any).mutualFollowers ?? [],
  };
}

/**
 * May the viewer see this account's follower/following lists? Two gates,
 * matching the rest of the privacy model: the owner's "followers" field
 * visibility, and private accounts — their posts are hidden from
 * non-followers, so the lists (who they follow / who follows them) must
 * not stay readable through a side endpoint. The owner always sees
 * their own lists; previewAsOther downgrades the owner to a stranger.
 */
async function canSeeFollowLists(
  ctx: { db: any },
  targetId: string,
  viewerId: string,
  previewAsOther: boolean,
): Promise<boolean> {
  if (targetId === viewerId && !previewAsOther) return true;
  let fieldVisibility = normalizeFieldVisibility(null);
  try {
    const state = await (ctx.db as any).accountState?.findUnique({ where: { userId: targetId } });
    fieldVisibility = normalizeFieldVisibility(state?.fieldVisibility);
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }
  const viewerFollowsOwner = previewAsOther
    ? false
    : Boolean(
        await ctx.db.follow.findUnique({
          where: { followerId_followingId: { followerId: viewerId, followingId: targetId } },
          select: { followerId: true },
        }),
      );
  if (!fieldVisibleTo(fieldVisibility, "followers", { isSelf: false, viewerFollowsOwner })) {
    return false;
  }
  if (!viewerFollowsOwner) {
    const target = await ctx.db.user.findUnique({
      where: { id: targetId },
      select: { isPrivate: true },
    });
    if (target?.isPrivate) return false;
  }
  return true;
}

export const userRouter = router({
  profile: protectedProcedure
    .input(
      z
        .object({
          userId: z.string().min(1).optional(),
          username: z.string().min(1).optional(),
          // Owner-only "view as someone else": the server returns the
          // stranger representation (privacy-filtered, isSelf false)
          // instead of the client hiding fields from the owner DTO.
          previewAsOther: z.boolean().optional(),
        })
        .refine((value) => Boolean(value.userId || value.username), {
          message: "Provide a user id or username",
        }),
    )
    .query(async ({ ctx, input }) => {
      const viewerId = ctx.session.user.id;
      const user = await ctx.db.user.findFirst({
        where: input.userId ? { id: input.userId } : { username: input.username },
        select: profileSelect,
      });

      if (!user) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
      }

      // Preview only ever downgrades the owner to a stranger; it can
      // never upgrade anyone else's view of a profile.
      const previewAsOther = Boolean(input.previewAsOther) && user.id === viewerId;
      const effectiveIsSelf = user.id === viewerId && !previewAsOther;

      // Etap 5: deactivated profiles are hidden (self still sees own,
      // but not in preview — strangers cannot see it at all),
      // per-field visibility is applied to the DTO below.
      let fieldVisibility = normalizeFieldVisibility(null);
      try {
        const state = await (ctx.db as any).accountState?.findUnique({ where: { userId: user.id } });
        if (state?.deactivatedAt && !effectiveIsSelf) {
          throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
        }
        fieldVisibility = normalizeFieldVisibility(state?.fieldVisibility);
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        if (!isMissingTableError(error)) throw error;
      }

      const follow =
        effectiveIsSelf || previewAsOther
          ? null
          : await ctx.db.follow.findUnique({
              where: {
                followerId_followingId: { followerId: viewerId, followingId: user.id },
              },
              select: { followerId: true },
            });

      const requested = effectiveIsSelf || previewAsOther ? null : await ctx.db.followRequest.findUnique({ where: { requesterId_targetId: { requesterId: viewerId, targetId: user.id } }, select: { requesterId: true } });
      const myFollowing = previewAsOther ? [] : await ctx.db.follow.findMany({ where: { followerId: viewerId }, select: { followingId: true } });
      const mutualRows = effectiveIsSelf || previewAsOther ? [] : await ctx.db.follow.findMany({
        where: { followingId: user.id, followerId: { in: myFollowing.map((f: any) => f.followingId) } },
        include: { follower: { select: { id: true, name: true, username: true, image: true } } }, take: 5,
      });
      // In preview the serializer must not see the owner as viewer, so
      // isSelf/private fields come out exactly as for a stranger.
      const dto = serializeProfile(
        { ...user, followRequested: Boolean(requested), mutualFollowers: mutualRows.map((r: any) => r.follower) },
        previewAsOther ? null : viewerId,
        Boolean(follow),
      );
      return applyProfilePrivacy(dto, fieldVisibility, {
        isSelf: effectiveIsSelf,
        // A previewing owner is a non-follower stranger, even for
        // "followers"-visible fields.
        viewerFollowsOwner: previewAsOther ? false : Boolean(follow),
      });
    }),

  search: protectedProcedure
    .input(z.object({ query: z.string().trim().max(60), sort: z.enum(["popular", "newest"]).default("popular") }))
    .query(async ({ ctx, input }) => {
      const query = input.query.trim();
      if (!query) return [];

      // Folded JS matching (diacritics, token order) over a bounded
      // window; blocked/muted accounts never appear in people results.
      const exclusions = await viewerExclusions(ctx.db, ctx.session.user.id);
      const parsed = parseSearchQuery(query.replace(/^@/, ""));
      const candidates = await ctx.db.user.findMany({
        where: exclusions.authorIds.length ? { id: { notIn: exclusions.authorIds } } : {},
        select: {
          id: true,
          name: true,
          username: true,
          image: true,
          bio: true,
          _count: { select: { followers: true, posts: { where: { parentId: null, deletedAt: null, moderation: { is: null } } } } },
        },
        orderBy: input.sort === "newest" ? [{ createdAt: "desc" }] : [{ followers: { _count: "desc" } }, { createdAt: "asc" }],
        take: 500,
      });
      const users = candidates.filter((user: any) => personMatchesSearch(user, parsed)).slice(0, 12);

      const follows = await ctx.db.follow.findMany({
        where: { followerId: ctx.session.user.id, followingId: { in: users.map((u: { id: string }) => u.id) } },
        select: { followingId: true },
      });
      const followingIds = new Set(follows.map((follow: { followingId: string }) => follow.followingId));
      return users.map((user: (typeof users)[number]) => ({
        id: user.id,
        name: user.name,
        username: user.username,
        image: user.image,
        bio: user.bio,
        followerCount: user._count.followers,
        postCount: user._count.posts,
        isSelf: user.id === ctx.session.user.id,
        isFollowing: followingIds.has(user.id),
      }));
    }),

  updateProfile: protectedProcedure
    .input(
      z.object({
        name: z
          .string()
          .trim()
          .min(2, "Name must be at least 2 characters")
          .max(50, "Name is too long")
          .optional(),
        username: usernameSchema.nullable().optional(),
        bio: optionalText(160, "Bio must be at most 160 characters"),
        isBusiness: z.boolean().optional(),
        website: z
          .string()
          .trim()
          .max(200, "Website is too long")
          .nullable()
          .optional()
          .transform((value, ctx) => {
            if (value === undefined) return undefined;
            if (!value) return null;
            if (!/^https?:\/\/\S+$/i.test(value)) {
              ctx.addIssue({
                code: "custom",
                message: "Enter a full website URL, starting with https://",
              });
              return z.NEVER;
            }
            return value;
          }),
        country: optionalText(60, "Country is too long"),
        city: optionalText(60, "City is too long"),
        gender: z
          .string()
          .nullable()
          .optional()
          .transform((value, ctx) => {
            if (value === undefined) return undefined;
            if (value === null || value === "") return null;
            if (!(GENDERS as readonly string[]).includes(value)) {
              ctx.addIssue({ code: "custom", message: "Select your gender" });
              return z.NEVER;
            }
            return value;
          }),
        dateOfBirth: optionalDateOfBirth,
        isPrivate: z.boolean().optional(),
        bannerStyle: optionalText(40, "Banner style is too long"),
        bannerUrl: z
          .string()
          .trim()
          .max(500, "Banner URL is too long")
          .nullable()
          .optional()
          .transform((value, ctx) => {
            if (value === undefined) return undefined;
            if (!value) return null;
            if (!/^https?:\/\/\S+$/i.test(value)) {
              ctx.addIssue({
                code: "custom",
                message: "Enter a full banner URL, starting with https://",
              });
              return z.NEVER;
            }
            return value;
          }),
        statusText: optionalText(80, "Status must be at most 80 characters"),
        profileLinks: z.array(z.object({ label: z.string().trim().min(1).max(30), url: z.string().trim().max(300).refine((v) => /^https?:\/\/\S+$/i.test(v), "Enter a full URL") })).max(3).optional(),
        birthdayDay: z.number().int().min(1).max(31).nullable().optional(),
        birthdayMonth: z.number().int().min(1).max(12).nullable().optional(),
        showBirthday: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { dateOfBirth, name, username, bio, website, country, city, gender, isPrivate, bannerStyle, bannerUrl, statusText, profileLinks, birthdayDay, birthdayMonth, showBirthday } = input;

      const data: {
        name?: string;
        username?: string | null;
        bio?: string | null;
        website?: string | null;
        isBusiness?: boolean;
        country?: string | null;
        city?: string | null;
        gender?: string | null;
        dateOfBirth?: Date | null;
        isPrivate?: boolean;
        bannerStyle?: string | null;
        bannerUrl?: string | null;
        statusText?: string | null;
        profileLinks?: typeof profileLinks;
        birthdayDay?: number | null;
        birthdayMonth?: number | null;
        showBirthday?: boolean;
      } = {};

      if (name !== undefined) data.name = name;
      if (username !== undefined) data.username = username;
      if (bio !== undefined) data.bio = bio;
      if (input.isBusiness !== undefined) data.isBusiness = input.isBusiness;
      if (website !== undefined) data.website = website;
      if (country !== undefined) data.country = country;
      if (city !== undefined) data.city = city;
      if (gender !== undefined) data.gender = gender;
      if (dateOfBirth !== undefined) data.dateOfBirth = dateOfBirth;
      if (isPrivate !== undefined) data.isPrivate = isPrivate;
      if (bannerStyle !== undefined) data.bannerStyle = bannerStyle;
      if (bannerUrl !== undefined) data.bannerUrl = bannerUrl;
      if (statusText !== undefined) data.statusText = statusText;
      if (profileLinks !== undefined) data.profileLinks = profileLinks;
      if (birthdayDay !== undefined) data.birthdayDay = birthdayDay;
      if (birthdayMonth !== undefined) data.birthdayMonth = birthdayMonth;
      if (showBirthday !== undefined) data.showBirthday = showBirthday;

      try {
        const user = await ctx.db.user.update({
          where: { id: ctx.session.user.id },
          data,
          select: profileSelect,
        });

        return serializeProfile(user, ctx.session.user.id, false);
      } catch (error) {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "P2002"
        ) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "That username is already taken",
          });
        }
        throw error;
      }
    }),

  suggestions: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(20).default(5) }).optional())
    .query(async ({ ctx, input }) => {
      const viewerId = ctx.session.user.id;
      const follows = await ctx.db.follow.findMany({
        where: { followerId: viewerId },
        select: { followingId: true },
      });
      const excluded = [viewerId, ...follows.map((follow: { followingId: string }) => follow.followingId)];
      const users = await ctx.db.user.findMany({
        where: { id: { notIn: excluded } },
        select: {
          id: true,
          name: true,
          username: true,
          image: true,
          bio: true,
          _count: { select: { followers: true, posts: { where: { parentId: null, deletedAt: null, moderation: { is: null } } } } },
        },
        orderBy: [{ followers: { _count: "desc" } }, { createdAt: "asc" }],
        take: input?.limit ?? 5,
      });
      return users.map((user: (typeof users)[number]) => ({
        id: user.id,
        name: user.name,
        username: user.username,
        image: user.image,
        bio: user.bio,
        followerCount: user._count.followers,
        postCount: user._count.posts,
        isSelf: false,
        isFollowing: false,
      }));
    }),

  followers: protectedProcedure
    .input(
      z.object({
        userId: z.string().min(1),
        limit: z.number().int().min(1).max(50).default(20),
        offset: z.number().int().min(0).default(0),
        // Same downgrade-only preview as user.profile.
        previewAsOther: z.boolean().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      // The follower list is the "followers" profile field: hiding the
      // count while still serving the list would leak the same data.
      const viewerId = ctx.session.user.id;
      const previewAsOther = Boolean(input.previewAsOther) && input.userId === viewerId;
      if (!(await canSeeFollowLists(ctx, input.userId, viewerId, previewAsOther))) {
        return { items: [], nextOffset: null };
      }
      const rows = await ctx.db.follow.findMany({
        where: { followingId: input.userId },
        include: {
          follower: {
            select: {
              id: true, name: true, username: true, image: true, bio: true,
              _count: { select: { followers: true, posts: { where: { parentId: null, deletedAt: null, moderation: { is: null } } } } },
            },
          },
        },
        // Follow has a composite PK (no id): followerId breaks ties so
        // offset pages cannot repeat/skip rows created in the same ms.
        orderBy: [{ createdAt: "desc" }, { followerId: "desc" }],
        take: input.limit + 1,
        skip: input.offset,
      });
      const hasMore = rows.length > input.limit;
      const page = hasMore ? rows.slice(0, input.limit) : rows;
      const mine = await ctx.db.follow.findMany({
        where: { followerId: ctx.session.user.id, followingId: { in: page.map((r: (typeof page)[number]) => r.follower.id) } },
        select: { followingId: true },
      });
      const followingIds = new Set(mine.map((follow: { followingId: string }) => follow.followingId));
      return {
        items: page.map((row: (typeof page)[number]) => ({
          id: row.follower.id,
          name: row.follower.name,
          username: row.follower.username,
          image: row.follower.image,
          bio: row.follower.bio,
          followerCount: row.follower._count.followers,
          postCount: row.follower._count.posts,
          isSelf: row.follower.id === ctx.session.user.id,
          isFollowing: followingIds.has(row.follower.id),
        })),
        nextOffset: hasMore ? input.offset + input.limit : null,
      };
    }),

  following: protectedProcedure
    .input(
      z.object({
        userId: z.string().min(1),
        limit: z.number().int().min(1).max(50).default(20),
        offset: z.number().int().min(0).default(0),
        // Same downgrade-only preview as user.profile / user.followers.
        previewAsOther: z.boolean().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const viewerId = ctx.session.user.id;
      const previewAsOther = Boolean(input.previewAsOther) && input.userId === viewerId;
      if (!(await canSeeFollowLists(ctx, input.userId, viewerId, previewAsOther))) {
        return { items: [], nextOffset: null };
      }
      const rows = await ctx.db.follow.findMany({
        where: { followerId: input.userId },
        include: {
          following: {
            select: {
              id: true, name: true, username: true, image: true, bio: true,
              _count: { select: { followers: true, posts: { where: { parentId: null, deletedAt: null, moderation: { is: null } } } } },
            },
          },
        },
        orderBy: [{ createdAt: "desc" }, { followingId: "desc" }],
        take: input.limit + 1,
        skip: input.offset,
      });
      const hasMore = rows.length > input.limit;
      const page = hasMore ? rows.slice(0, input.limit) : rows;
      const mine = await ctx.db.follow.findMany({
        where: { followerId: ctx.session.user.id, followingId: { in: page.map((r: (typeof page)[number]) => r.following.id) } },
        select: { followingId: true },
      });
      const followingIds = new Set(mine.map((follow: { followingId: string }) => follow.followingId));
      return {
        items: page.map((row: (typeof page)[number]) => ({
          id: row.following.id,
          name: row.following.name,
          username: row.following.username,
          image: row.following.image,
          bio: row.following.bio,
          followerCount: row.following._count.followers,
          postCount: row.following._count.posts,
          isSelf: row.following.id === ctx.session.user.id,
          isFollowing: followingIds.has(row.following.id),
        })),
        nextOffset: hasMore ? input.offset + input.limit : null,
      };
    }),


  trendingPeople: protectedProcedure.input(z.object({ limit: z.number().int().min(1).max(20).default(8) }).optional()).query(async ({ ctx, input }) => {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const rows = await ctx.db.follow.groupBy({ by: ["followingId"], where: { createdAt: { gte: since } }, _count: { followingId: true }, orderBy: { _count: { followingId: "desc" } }, take: input?.limit ?? 8 });
    const users = await ctx.db.user.findMany({ where: { id: { in: rows.map((r: any) => r.followingId) } }, select: { id: true, name: true, username: true, image: true, bio: true, _count: { select: { followers: true, posts: { where: { parentId: null, deletedAt: null, moderation: { is: null } } } } } } });
    const byId = new Map(users.map((u: any) => [u.id, u]));
    const mine = await ctx.db.follow.findMany({ where: { followerId: ctx.session.user.id }, select: { followingId: true } });
    const followingIds = new Set(mine.map((f: any) => f.followingId));
    return rows.map((row: any) => byId.get(row.followingId)).filter(Boolean).map((user: any) => ({ id: user.id, name: user.name, username: user.username, image: user.image, bio: user.bio, followerCount: user._count.followers, postCount: user._count.posts, isSelf: user.id === ctx.session.user.id, isFollowing: followingIds.has(user.id) }));
  }),
  toggleFollow: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const followerId = ctx.session.user.id;

      if (input.userId === followerId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot follow yourself" });
      }

      const target = await ctx.db.user.findUnique({
        where: { id: input.userId },
        select: { id: true, isPrivate: true },
      });

      if (!target) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
      }

      const existing = await ctx.db.follow.findUnique({
        where: {
          followerId_followingId: { followerId, followingId: target.id },
        },
      });
      if (!existing && target.isPrivate) {
        const requested = await ctx.db.followRequest.findUnique({ where: { requesterId_targetId: { requesterId: followerId, targetId: target.id } } });
        if (requested) {
          await ctx.db.followRequest.deleteMany({ where: { requesterId: followerId, targetId: target.id } });
          const followerCount = await ctx.db.follow.count({ where: { followingId: target.id } });
          return { following: false, requested: false, followerCount };
        }
        try {
          await ctx.db.followRequest.create({ data: { requesterId: followerId, targetId: target.id } });
          await notify(ctx.db, { recipientIds: [target.id], actorId: followerId, type: "FOLLOW_REQUEST" });
        } catch (error) {
          // Concurrent identical request already created it (and notified).
          if (!isUniqueViolation(error)) throw error;
        }
        const followerCount = await ctx.db.follow.count({ where: { followingId: target.id } });
        return { following: false, requested: true, followerCount };
      }

      // Race-safe toggle (double-click / two tabs): deleteMany never
      // throws on an already-removed row, and a P2002 on create means
      // the concurrent request already followed — answer that state
      // instead of a 500, notifying only from the creating request.
      let following: boolean;
      if (existing) {
        await ctx.db.follow.deleteMany({
          where: { followerId, followingId: target.id },
        });
        following = false;
      } else {
        try {
          await ctx.db.follow.create({
            data: { followerId, followingId: target.id },
          });
          await notify(ctx.db, {
            recipientIds: [target.id],
            actorId: followerId,
            type: "FOLLOW",
          });
        } catch (error) {
          if (!isUniqueViolation(error)) throw error;
        }
        following = true;
      }

      const followerCount = await ctx.db.follow.count({
        where: { followingId: target.id },
      });

      return { following, requested: false, followerCount };
    }),
});
