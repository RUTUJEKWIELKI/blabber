import { canonicalUsername, isCanonicalUsername, isReservedUsername, USERNAME_RESERVED_MESSAGE, usernameSchema } from "@blabber/auth/username";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Context } from "../context";
import { protectedProcedure, router } from "../index";
import { applyProfilePrivacy } from "../lib/account";
import { notify } from "../lib/notifications";
import { onboardingPeople } from "../lib/onboarding-people";
import { isUniqueViolation } from "../lib/prisma-errors";
import {
  accountSelect, canReadNetwork, peopleAccess, personSelect, projectPeople, publicPostCounts,
} from "../lib/people-privacy";
import { parseSearchQuery, personMatchesSearch } from "../lib/search";

export const GENDERS = ["Female", "Male", "Non-binary", "Other", "Prefer not to say"] as const;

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
  ...accountSelect,
  verified: true,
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
    verified: user.verified === true,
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
  ctx: Context,
  targetId: string,
  viewerId: string,
  previewAsOther: boolean,
): Promise<boolean> {
  if (targetId === viewerId && !previewAsOther) return true;
  const target = await ctx.db.user.findUnique({ where: { id: targetId }, select: accountSelect });
  if (!target) return false;
  const access = (await peopleAccess(ctx.db, viewerId, [target], { previewAsOther })).get(targetId);
  return Boolean(access && canReadNetwork(target, access));
}

const handleSelect = { id: true, username: true } as const;

async function readOwnHandle(db: Context["db"], id: string) {
  const owner = await db.user.findUnique({ where: { id }, select: handleSelect });
  if (!owner) throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
  return owner;
}

export const userRouter = router({
  myUsername: protectedProcedure.query(({ ctx }) => readOwnHandle(ctx.db, ctx.session.user.id)),

  claimMyUsername: protectedProcedure
    .input(z.object({ expectedUserId: z.string().min(1), username: usernameSchema }))
    .mutation(async ({ ctx, input }) => {
      const id = ctx.session.user.id;
      // A stale tab may survive sign-out and a different account signing in.
      if (id !== input.expectedUserId) throw new TRPCError({ code: "PRECONDITION_FAILED" });
      const owner = await readOwnHandle(ctx.db, id);
      // A non-canonical legacy handle (" Alex_1 ") still needs claiming:
      // the CAS below compares against the exact observed value, so
      // normalizing it (or picking another name) is safe, and a taken
      // canonical form conflicts instead of duplicating by case/spacing.
      if (isCanonicalUsername(owner.username)) return owner;
      // Reserved handles cannot be claimed. The one exception is
      // normalizing a legacy row that already holds the reserved name
      // in non-canonical form (" Admin " -> "admin"): that is keeping
      // a handle, not claiming a new one.
      if (isReservedUsername(input.username) &&
          canonicalUsername(owner.username) !== input.username) {
        throw new TRPCError({ code: "CONFLICT", message: USERNAME_RESERVED_MESSAGE });
      }
      try {
        // Compare with the observed value, not just the id: a late second
        // tab or retried response must never rename an already claimed account.
        const claim = await ctx.db.user.updateMany({
          where: { id, username: owner.username }, data: { username: input.username },
        });
        if (claim.count === 1) return { id, username: input.username };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        throw new TRPCError({ code: "CONFLICT", message: "That username is already taken" });
      }
      return readOwnHandle(ctx.db, id);
    }),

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

      if (effectiveIsSelf) return serializeProfile(user, viewerId, false);

      const access = (await peopleAccess(ctx.db, viewerId, [user], { previewAsOther })).get(user.id);
      if (!access) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
      }

      const network = canReadNetwork(user, access);
      const [requested, mutualRows, counts] = await Promise.all([
        previewAsOther ? null : ctx.db.followRequest.findUnique({
          where: { requesterId_targetId: { requesterId: viewerId, targetId: user.id } },
          select: { requesterId: true },
        }),
        !network || previewAsOther ? [] : ctx.db.follow.findMany({
          where: { followingId: user.id, follower: { followers: { some: { followerId: viewerId } } } },
          select: { follower: { select: { ...accountSelect, name: true, username: true, image: true } } },
          take: 5,
        }),
        publicPostCounts(ctx.db, user.isPrivate ? [] : [user.id], previewAsOther ? null : viewerId),
      ]);
      const mutualAccess = await peopleAccess(ctx.db, viewerId, mutualRows.map(row => row.follower), { discovery: true });
      const mutualFollowers = mutualRows.flatMap(({ follower }) => {
        const visibility = mutualAccess.get(follower.id);
        if (!visibility || !canReadNetwork(follower, visibility)) return [];
        const { id, name, username, image } = follower;
        return [{ id, name, username, image }];
      });
      const dto = serializeProfile(user, previewAsOther ? null : viewerId, access.viewerFollowsOwner);
      const locked = user.isPrivate && !access.viewerFollowsOwner;
      return applyProfilePrivacy({
        ...dto,
        ...(locked ? {
          bio: null, statusText: null, musicStatus: null, profileLinks: [], bannerUrl: null,
          website: null, email: null, city: null, country: null, region: null, birthday: null, showBirthday: false,
        } : {}),
        postCount: user.isPrivate ? null : counts.get(user.id) ?? 0,
        followerCount: network ? user._count.followers : null,
        followingCount: network ? user._count.following : null,
        followRequested: Boolean(requested),
        mutualFollowers,
      }, access.fieldVisibility, access);
    }),

  search: protectedProcedure
    .input(z.object({ query: z.string().trim().max(100), sort: z.enum(["popular", "newest"]).default("popular") }))
    .query(async ({ ctx, input }) => {
      const query = input.query.trim();
      if (!query) return [];

      // Folded JS matching (diacritics, token order) over a bounded
      // window; blocked/muted accounts never appear in people results.
      const parsed = parseSearchQuery(query);
      if (!parsed.hasTerms) return [];
      // Usernames are unique and stored lowercase. Look up an explicit
      // handle even outside the bounded discovery window. For plain text
      // put an exact username first; still authorize it like every row.
      const handle = parsed.fromUsername ?? (/^[a-z0-9_]{3,20}$/i.test(query) ? query.toLowerCase() : null);
      const [exact, sampled] = await Promise.all([
        handle ? ctx.db.user.findUnique({ where: { username: handle }, select: personSelect }) : null,
        parsed.fromUsername ? [] : ctx.db.user.findMany({
          select: personSelect,
          orderBy: input.sort === "newest" ? [{ createdAt: "desc" }] : [{ followers: { _count: "desc" } }, { createdAt: "asc" }],
          take: 500,
        }),
      ]);
      const candidates = exact ? [exact, ...sampled.filter(row => row.id !== exact.id)] : sampled;
      return projectPeople(ctx.db, ctx.session.user.id, candidates, {
        match: person => personMatchesSearch(person, parsed),
        limit: 12,
      });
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
        username: usernameSchema.optional(),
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
        username?: string;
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
      if (username !== undefined) {
        // Renaming into a reserved handle is refused; a legacy account
        // that already owns one may keep (and re-submit) it unchanged.
        if (isReservedUsername(username)) {
          const owner = await readOwnHandle(ctx.db, ctx.session.user.id);
          if (canonicalUsername(owner.username) !== username) {
            throw new TRPCError({ code: "CONFLICT", message: USERNAME_RESERVED_MESSAGE });
          }
        }
        data.username = username;
      }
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
    .input(z.object({
      limit: z.number().int().min(1).max(20).default(5),
      basis: z.literal("interests").optional(),
    }).optional())
    .query(async ({ ctx, input }) => {
      const viewerId = ctx.session.user.id;
      const limit = input?.limit ?? 5;
      if (input?.basis === "interests") {
        return onboardingPeople(ctx.db, viewerId, limit);
      }
      const users = await ctx.db.user.findMany({
        where: { id: { not: viewerId }, isPrivate: false, followers: { none: { followerId: viewerId } } },
        select: personSelect,
        orderBy: [{ followers: { _count: "desc" } }, { createdAt: "asc" }],
        take: limit * 3,
      });
      return projectPeople(ctx.db, viewerId, users, { publicOnly: true, limit });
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
        include: { follower: { select: personSelect } },
        orderBy: [{ createdAt: "desc" }, { followerId: "desc" }],
        take: input.limit + 1,
        skip: input.offset,
      });
      const hasMore = rows.length > input.limit;
      const page = hasMore ? rows.slice(0, input.limit) : rows;
      return {
        items: await projectPeople(ctx.db, viewerId, page.map(row => row.follower), {
          previewAsOther,
          hidePrivateNetwork: input.userId !== viewerId || previewAsOther,
        }),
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
        include: { following: { select: personSelect } },
        orderBy: [{ createdAt: "desc" }, { followingId: "desc" }],
        take: input.limit + 1,
        skip: input.offset,
      });
      const hasMore = rows.length > input.limit;
      const page = hasMore ? rows.slice(0, input.limit) : rows;
      return {
        items: await projectPeople(ctx.db, viewerId, page.map(row => row.following), {
          previewAsOther,
          hidePrivateNetwork: input.userId !== viewerId || previewAsOther,
        }),
        nextOffset: hasMore ? input.offset + input.limit : null,
      };
    }),


  trendingPeople: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(20).default(8) }).optional())
    .query(async ({ ctx, input }) => {
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const limit = input?.limit ?? 8;
      const rows = await ctx.db.follow.groupBy({
        by: ["followingId"],
        where: { createdAt: { gte: since }, following: { isPrivate: false } },
        _count: { followingId: true },
        orderBy: { _count: { followingId: "desc" } },
        take: limit * 3,
      });
      const users = await ctx.db.user.findMany({
        where: { id: { in: rows.map(row => row.followingId) } },
        select: personSelect,
      });
      const byId = new Map(users.map(user => [user.id, user]));
      const ordered = rows.flatMap(row => byId.get(row.followingId) ?? []);
      return projectPeople(ctx.db, ctx.session.user.id, ordered, { publicOnly: true, limit });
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
        select: accountSelect,
      });

      const access = target && (await peopleAccess(ctx.db, followerId, [target])).get(target.id);
      if (!target || !access) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
      }

      const visibleCount = (following: boolean) =>
        canReadNetwork(target, { ...access, viewerFollowsOwner: following })
          ? ctx.db.follow.count({ where: { followingId: target.id } })
          : null;
      const existing = await ctx.db.follow.findUnique({
        where: {
          followerId_followingId: { followerId, followingId: target.id },
        },
      });
      if (!existing && target.isPrivate) {
        const requested = await ctx.db.followRequest.findUnique({ where: { requesterId_targetId: { requesterId: followerId, targetId: target.id } } });
        if (requested) {
          await ctx.db.followRequest.deleteMany({ where: { requesterId: followerId, targetId: target.id } });
          const followerCount = await visibleCount(false);
          return { following: false, requested: false, followerCount };
        }
        try {
          await ctx.db.followRequest.create({ data: { requesterId: followerId, targetId: target.id } });
          await notify(ctx.db, { recipientIds: [target.id], actorId: followerId, type: "FOLLOW_REQUEST" });
        } catch (error) {
          // Concurrent identical request already created it (and notified).
          if (!isUniqueViolation(error)) throw error;
        }
        const followerCount = await visibleCount(false);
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

      const followerCount = await visibleCount(following);

      return { following, requested: false, followerCount };
    }),
});
