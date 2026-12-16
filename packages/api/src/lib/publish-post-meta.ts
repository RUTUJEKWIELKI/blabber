import { TRPCError } from "@trpc/server";
import { z } from "zod";

export const postVisibilitySchema = z.enum(["public", "friends", "closeFriends", "list", "onlyMe"]);
export const postReplyPolicySchema = z.enum(["everyone", "following", "friends", "nobody"]);
export const postQuotePolicySchema = z.enum(["everyone", "nobody"]);

const mediaUrl = z.string().trim().max(500).refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}, "Enter a full URL starting with https://");

export const publishPostMetaSchema = z.object({
  visibility: postVisibilitySchema.default("public"),
  friendsListId: z.string().min(1).max(128).nullish(),
  spoiler: z.boolean().default(false),
  contentWarning: z.string().trim().max(120).nullish(),
  replyPolicy: postReplyPolicySchema.default("everyone"),
  quotePolicy: postQuotePolicySchema.default("everyone"),
  gallery: z.array(mediaUrl).max(8).optional(),
}).strict().refine((meta) => (meta.visibility === "list") === Boolean(meta.friendsListId), {
  path: ["friendsListId"],
  message: "Pick one of your friend lists",
});

export async function assertOwnedPostAudience(
  db: { friendList: { findFirst: (args: { where: { id: string; ownerId: string }; select: { id: true } }) => Promise<{ id: string } | null> } },
  ownerId: string,
  meta: z.output<typeof publishPostMetaSchema>,
) {
  if (meta.visibility !== "list") return;
  if (!meta.friendsListId || !await db.friendList.findFirst({
    where: { id: meta.friendsListId, ownerId },
    select: { id: true },
  })) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of your friend lists" });
  }
}
