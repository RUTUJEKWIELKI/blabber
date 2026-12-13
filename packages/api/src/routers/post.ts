import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { protectedProcedure, router } from "../index";
import { notify, notifyMentions } from "../lib/notifications";
import { normalizeHashtag, parseHashtags } from "../lib/text";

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
  editedAt: Date | null;
  pinnedAt: Date | null;
  createdAt: Date;
  author: { id: string; name: string; username: string | null; image: string | null };
  _count: { likes: number; replies: number };
  likes: { userId: string }[];
  bookmarks: { userId: string }[];
};

function serializePost(post: PostRecord, currentUserId: string) {
  return {
    id: post.id,
    content: post.content,
    parentId: post.parentId,
    createdAt: post.createdAt.toISOString(),
    editedAt: post.editedAt?.toISOString() ?? null,
    pinnedAt: post.pinnedAt?.toISOString() ?? null,
    author: post.author,
    likeCount: post._count.likes,
    replyCount: post._count.replies,
    likedByMe: post.likes.some((like) => like.userId === currentUserId),
    bookmarkedByMe: post.bookmarks.some((bookmark) => bookmark.userId === currentUserId),
    hashtags: parseHashtags(post.content),
  };
}

function postInclude(currentUserId: string) {
  return {
    author: { select: authorSelect },
    _count: { select: { likes: true, replies: true } },
    likes: { where: { userId: currentUserId }, select: { userId: true } },
    bookmarks: { where: { userId: currentUserId }, select: { userId: true } },
  } as const;
}

const postContentSchema = z
  .string()
  .trim()
  .min(1, "Write something first")
  .max(MAX_POST_LENGTH, `Posts can be at most ${MAX_POST_LENGTH} characters`);

async function requireOwnPost(
  ctx: { db: any; session: { user: { id: string } } },
  id: string,
  action: string,
) {
  const post = await ctx.db.post.findUnique({
    where: { id },
    select: { id: true, authorId: true, parentId: true, pinnedAt: true },
  });
  if (!post) {
    throw new TRPCError({ code: "NOT_FOUND", message: "That post does not exist" });
  }
  if (post.authorId !== ctx.session.user.id) {
    throw new TRPCError({ code: "FORBIDDEN", message: `You can only ${action} your own posts` });
  }
  return post;
}

export const postRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        limit: z.number().int().min(1).max(50).default(20),
        cursor: z.string().nullish(),
        authorId: z.string().nullish(),
        following: z.boolean().default(false),
        query: z.string().trim().max(100).optional(),
        hashtag: z.string().trim().max(60).optional(),
        likedById: z.string().nullish(),
        bookmarkedOnly: z.boolean().default(false),
        repliesByAuthorId: z.string().nullish(),
        sort: z.enum(["latest", "top"]).default("latest"),
        pinnedOnly: z.boolean().default(false),
      }),
    )
    .query(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const where: Record<string, unknown> = {};

      if (input.repliesByAuthorId) {
        where.parentId = { not: null };
        where.authorId = input.repliesByAuthorId;
      } else if (input.likedById) {
        where.likes = { some: { userId: input.likedById } };
      } else if (input.bookmarkedOnly) {
        where.bookmarks = { some: { userId: currentUserId } };
      } else {
        where.parentId = null;
      }

      if (input.pinnedOnly) {
        where.pinnedAt = { not: null };
      }

      if (input.authorId && !input.repliesByAuthorId) {
        where.authorId = input.authorId;
      }

      if (input.following) {
        const follows = await ctx.db.follow.findMany({
          where: { followerId: currentUserId },
          select: { followingId: true },
        });
        where.authorId = {
          in: [currentUserId, ...follows.map((follow: { followingId: string }) => follow.followingId)],
        };
      }

      if (input.query) {
        where.content = { contains: input.query, mode: "insensitive" };
      }

      const hashtag = input.hashtag ? normalizeHashtag(input.hashtag) : "";
      if (hashtag) {
        where.content = { contains: `#${hashtag}`, mode: "insensitive" };
      }

      const posts = await ctx.db.post.findMany({
        where,
        include: postInclude(currentUserId),
        orderBy:
          input.sort === "top"
            ? [{ likes: { _count: "desc" } }, { replies: { _count: "desc" } }, { createdAt: "desc" }, { id: "desc" }]
            : [{ createdAt: "desc" }, { id: "desc" }],
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      });

      const hasMore = posts.length > input.limit;
      const page = hasMore ? posts.slice(0, input.limit) : posts;

      return {
        items: page.map((post: PostRecord) => serializePost(post, currentUserId)),
        nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
      };
    }),

  trendingHashtags: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(20).default(8) }).optional())
    .query(async ({ ctx, input }) => {
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const recent = await ctx.db.post.findMany({
        where: { createdAt: { gte: since } },
        select: { content: true },
        orderBy: { createdAt: "desc" },
        take: 500,
      });
      const counts = new Map<string, number>();
      for (const post of recent) {
        for (const tag of parseHashtags(post.content)) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
      return [...counts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
        .slice(0, input?.limit ?? 8);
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
        replies: replies.map((reply: PostRecord) => serializePost(reply, currentUserId)),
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
      let parentAuthorId: string | null = null;

      if (input.parentId) {
        const parent = await ctx.db.post.findUnique({
          where: { id: input.parentId },
          select: { id: true, parentId: true, authorId: true },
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
        parentAuthorId = parent.authorId;
      }

      const post = await ctx.db.post.create({
        data: {
          content: input.content,
          parentId,
          authorId: ctx.session.user.id,
        },
        include: postInclude(ctx.session.user.id),
      });

      if (parentAuthorId) {
        await notify(ctx.db, {
          recipientIds: [parentAuthorId],
          actorId: ctx.session.user.id,
          type: "REPLY",
          postId: post.id,
        });
      }
      await notifyMentions(ctx.db, {
        content: input.content,
        actorId: ctx.session.user.id,
        postId: post.id,
        excludeIds: parentAuthorId ? [parentAuthorId] : [],
      });

      return serializePost(post, ctx.session.user.id);
    }),

  update: protectedProcedure
    .input(z.object({ id: z.string().min(1), content: postContentSchema }))
    .mutation(async ({ ctx, input }) => {
      await requireOwnPost(ctx, input.id, "edit");
      const post = await ctx.db.post.update({
        where: { id: input.id },
        data: { content: input.content, editedAt: new Date() },
        include: postInclude(ctx.session.user.id),
      });
      return serializePost(post, ctx.session.user.id);
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await requireOwnPost(ctx, input.id, "delete");
      await ctx.db.post.delete({ where: { id: input.id } });
      return { id: input.id };
    }),

  toggleLike: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const currentUserId = ctx.session.user.id;
      const post = await ctx.db.post.findUnique({
        where: { id: input.id },
        select: { id: true, authorId: true },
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
        await notify(ctx.db, {
          recipientIds: [post.authorId],
          actorId: currentUserId,
          type: "LIKE",
          postId: post.id,
        });
      }

      const likeCount = await ctx.db.like.count({ where: { postId: post.id } });

      return { liked: !existing, likeCount };
    }),

  toggleBookmark: protectedProcedure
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
      const existing = await ctx.db.bookmark.findUnique({
        where: { userId_postId: { userId: currentUserId, postId: post.id } },
      });
      if (existing) {
        await ctx.db.bookmark.delete({
          where: { userId_postId: { userId: currentUserId, postId: post.id } },
        });
      } else {
        await ctx.db.bookmark.create({ data: { userId: currentUserId, postId: post.id } });
      }
      return { bookmarked: !existing };
    }),

  togglePin: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const post = await requireOwnPost(ctx, input.id, "pin");
      if (post.parentId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only top-level posts can be pinned" });
      }
      if (post.pinnedAt) {
        await ctx.db.post.update({ where: { id: post.id }, data: { pinnedAt: null } });
        return { pinned: false };
      }
      // One pinned post per profile: clear the previous pin first.
      await ctx.db.post.updateMany({
        where: { authorId: ctx.session.user.id, pinnedAt: { not: null } },
        data: { pinnedAt: null },
      });
      await ctx.db.post.update({ where: { id: post.id }, data: { pinnedAt: new Date() } });
      return { pinned: true };
    }),
});
