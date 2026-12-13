import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";

export const MAX_POST_LENGTH = 280;

const authorSelect = {
  id: true,
  name: true,
  username: true,
  image: true,
} as const;

type PostRecord = {
  id: string;
  content: string;
  parentId: string | null;
  createdAt: Date;
  author: { id: string; name: string; username: string | null; image: string | null };
  _count: { likes: number; replies: number };
  likes: { userId: string }[];
};

function serializePost(post: PostRecord, currentUserId: string) {
  return {
    id: post.id,
    content: post.content,
    parentId: post.parentId,
    createdAt: post.createdAt.toISOString(),
    author: post.author,
    likeCount: post._count.likes,
    replyCount: post._count.replies,
    likedByMe: post.likes.some((like) => like.userId === currentUserId),
  };
}

function postInclude(currentUserId: string) {
  return {
    author: { select: authorSelect },
    _count: { select: { likes: true, replies: true } },
    likes: { where: { userId: currentUserId }, select: { userId: true } },
  } as const;
}

const postContentSchema = z
  .string()
  .trim()
  .min(1, "Write something first")
  .max(MAX_POST_LENGTH, `Posts can be at most ${MAX_POST_LENGTH} characters`);

export const postRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().nullish(),
        authorId: z.string().nullish(),
        following: z.boolean().default(false),
        query: z.string().trim().max(100).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const where: Record<string, unknown> = { parentId: null };

      if (input.authorId) {
        where.authorId = input.authorId;
      }

      if (input.following) {
        const follows = await ctx.db.follow.findMany({
          where: { followerId: currentUserId },
          select: { followingId: true },
        });
        where.authorId = {
          in: [currentUserId, ...follows.map((follow) => follow.followingId)],
        };
      }

      if (input.query) {
        where.content = { contains: input.query, mode: "insensitive" };
      }

      const posts = await ctx.db.post.findMany({
        where,
        include: postInclude(currentUserId),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });

      const hasMore = posts.length > input.limit;
      const page = hasMore ? posts.slice(0, input.limit) : posts;

      return {
        items: page.map((post) => serializePost(post, currentUserId)),
        nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
      };
    }),

  byId: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await ctx.db.post.findUnique({
        where: { id: input.id },
        include: postInclude(currentUserId),
      });

      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }

      const replies = await ctx.db.post.findMany({
        where: { parentId: post.id },
        include: postInclude(currentUserId),
        orderBy: { createdAt: "asc" },
      });

      return {
        post: serializePost(post, currentUserId),
        replies: replies.map((reply) => serializePost(reply, currentUserId)),
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        content: postContentSchema,
        parentId: z.string().min(1).nullish(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let parentId: string | null = null;

      if (input.parentId) {
        const parent = await ctx.db.post.findUnique({
          where: { id: input.parentId },
          select: { id: true, parentId: true },
        });

        if (!parent) {
          throw new TRPCError({ code: "NOT_FOUND", message: "The post you are replying to is gone" });
        }

        if (parent.parentId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Replies can only be added to a top-level post",
          });
        }

        parentId = parent.id;
      }

      const post = await ctx.db.post.create({
        data: {
          content: input.content,
          parentId,
          authorId: ctx.session.user.id,
        },
        include: postInclude(ctx.session.user.id),
      });

      return serializePost(post, ctx.session.user.id);
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const post = await ctx.db.post.findUnique({
        where: { id: input.id },
        select: { id: true, authorId: true },
      });

      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }

      if (post.authorId !== ctx.session.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You can only delete your own posts" });
      }

      await ctx.db.post.delete({ where: { id: post.id } });
      return { id: post.id };
    }),

  toggleLike: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await ctx.db.post.findUnique({
        where: { id: input.id },
        select: { id: true },
      });

      if (!post) {
        throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
      }

      const existing = await ctx.db.like.findUnique({
        where: { userId_postId: { userId: currentUserId, postId: post.id } },
      });

      if (existing) {
        await ctx.db.like.delete({
          where: { userId_postId: { userId: currentUserId, postId: post.id } },
        });
      } else {
        await ctx.db.like.create({
          data: { userId: currentUserId, postId: post.id },
        });
      }

      const likeCount = await ctx.db.like.count({ where: { postId: post.id } });

      return { liked: !existing, likeCount };
    }),
});
