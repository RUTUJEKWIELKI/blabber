import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { notify } from "../lib/notifications";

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
  bio: true,
  createdAt: true,
  _count: {
    select: {
      posts: { where: { parentId: null } },
      followers: true,
      following: true,
    },
  },
} as const;

type ProfileRecord = {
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
    email: isSelf ? user.email : null,
    image: user.image,
    username: user.username,
    dateOfBirth: isSelf && user.dateOfBirth ? user.dateOfBirth.toISOString() : null,
    gender: isSelf ? user.gender : null,
    phoneNumber: isSelf ? user.phoneNumber : null,
    country: user.country,
    city: user.city,
    website: user.website,
    bio: user.bio,
    joinedAt: user.createdAt.toISOString(),
    postCount: user._count.posts,
    followerCount: user._count.followers,
    followingCount: user._count.following,
    isSelf,
    isFollowing,
  };
}

export const userRouter = router({
  profile: protectedProcedure
    .input(
      z
        .object({
          userId: z.string().min(1).optional(),
          username: z.string().min(1).optional(),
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

      const follow =
        user.id === viewerId
          ? null
          : await ctx.db.follow.findUnique({
              where: {
                followerId_followingId: { followerId: viewerId, followingId: user.id },
              },
              select: { followerId: true },
            });

      return serializeProfile(user, viewerId, Boolean(follow));
    }),

  search: protectedProcedure
    .input(z.object({ query: z.string().trim().max(60) }))
    .query(async ({ ctx, input }) => {
      const query = input.query.trim();
      if (!query) return [];

      const users = await ctx.db.user.findMany({
        where: {
          OR: [
            { name: { contains: query, mode: "insensitive" } },
            { username: { contains: query, mode: "insensitive" } },
          ],
        },
        select: {
          id: true,
          name: true,
          username: true,
          image: true,
          bio: true,
          _count: { select: { followers: true, posts: { where: { parentId: null } } } },
        },
        orderBy: [{ followers: { _count: "desc" } }, { createdAt: "asc" }],
        take: 8,
      });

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
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { dateOfBirth, name, username, bio, website, country, city, gender } = input;

      const data: {
        name?: string;
        username?: string | null;
        bio?: string | null;
        website?: string | null;
        country?: string | null;
        city?: string | null;
        gender?: string | null;
        dateOfBirth?: Date | null;
      } = {};

      if (name !== undefined) data.name = name;
      if (username !== undefined) data.username = username;
      if (bio !== undefined) data.bio = bio;
      if (website !== undefined) data.website = website;
      if (country !== undefined) data.country = country;
      if (city !== undefined) data.city = city;
      if (gender !== undefined) data.gender = gender;
      if (dateOfBirth !== undefined) data.dateOfBirth = dateOfBirth;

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
          _count: { select: { followers: true, posts: { where: { parentId: null } } } },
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
      }),
    )
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.follow.findMany({
        where: { followingId: input.userId },
        include: {
          follower: {
            select: {
              id: true, name: true, username: true, image: true, bio: true,
              _count: { select: { followers: true, posts: { where: { parentId: null } } } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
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
      }),
    )
    .query(async ({ ctx, input }) => {
      const rows = await ctx.db.follow.findMany({
        where: { followerId: input.userId },
        include: {
          following: {
            select: {
              id: true, name: true, username: true, image: true, bio: true,
              _count: { select: { followers: true, posts: { where: { parentId: null } } } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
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

  toggleFollow: protectedProcedure
    .input(z.object({ userId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const followerId = ctx.session.user.id;

      if (input.userId === followerId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot follow yourself" });
      }

      const target = await ctx.db.user.findUnique({
        where: { id: input.userId },
        select: { id: true },
      });

      if (!target) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That profile does not exist" });
      }

      const existing = await ctx.db.follow.findUnique({
        where: {
          followerId_followingId: { followerId, followingId: target.id },
        },
      });

      if (existing) {
        await ctx.db.follow.delete({
          where: {
            followerId_followingId: { followerId, followingId: target.id },
          },
        });
      } else {
        await ctx.db.follow.create({
          data: { followerId, followingId: target.id },
        });
        await notify(ctx.db, {
          recipientIds: [target.id],
          actorId: followerId,
          type: "FOLLOW",
        });
      }

      const followerCount = await ctx.db.follow.count({
        where: { followingId: target.id },
      });

      return { following: !existing, followerCount };
    }),
});
