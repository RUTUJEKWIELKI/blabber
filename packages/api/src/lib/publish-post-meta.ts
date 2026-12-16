import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { FEED_LANGUAGES } from "./feed-languages";

import type { Context } from "../context";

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

// Creation requires an explicit audience, including public. A cached client
// that still tries to attach metadata after creation must fail before writing.
const fields = z.strictObject({
  visibility: postVisibilitySchema,
  friendsListId: z.string().trim().min(1).max(128).nullish(),
  spoiler: z.boolean().optional(),
  contentWarning: z.string().trim().max(120).nullish(),
  replyPolicy: postReplyPolicySchema.optional(),
  quotePolicy: postQuotePolicySchema.optional(),
  language: z.enum(FEED_LANGUAGES).nullish(),
  gallery: z.array(mediaUrl).max(8).optional(),
});

type Audience = { visibility?: string; friendsListId?: string | null; gallery?: readonly string[] };
const hasMatchingList = (meta: Audience) => (meta.visibility === "list") === Boolean(meta.friendsListId);
const listError = { path: ["friendsListId"], message: "Pick one of your friend lists" };
export const publishPostMetaSchema = fields.refine(hasMatchingList, listError);
export const editPostMetaSchema = fields.partial().refine(hasMatchingList, listError);

// The caller cannot select a different audience for a reply. This row
// imposes no extra restriction; the parent's live access check is mandatory.
export const inheritedReplyMeta = { visibility: "public" } as const;

// Today's post objects have permanent, publicly readable URLs. Do not
// present them as private attachments. Check both before a composer upload
// and at publication: account privacy can change while a draft is open.
function refusePublicAttachment(): never {
  throw new TRPCError({ code: "BAD_REQUEST", message: "composer.publicImagesOnly" });
}

export async function assertPublicMediaOwner(db: Pick<Context["db"], "user">, ownerId: string) {
  const owner = await db.user.findUnique({ where: { id: ownerId }, select: { isPrivate: true } });
  if (owner?.isPrivate !== false) refusePublicAttachment();
}

export async function assertOwnedPostAudience(
  db: Pick<Context["db"], "friendList" | "user">,
  ownerId: string,
  meta: Audience,
  media: { imageUrl?: string | null; linkImage?: string | null; parentId?: string | null } = {},
) {
  // A reply's public sentinel does not guarantee a public parent. A partial
  // edit can narrow an existing post or clear media; adding a gallery must
  // supply the public audience explicitly in the same write.
  if (media.imageUrl || media.linkImage || meta.gallery?.length) {
    if (media.parentId || meta.visibility !== "public") refusePublicAttachment();
    await assertPublicMediaOwner(db, ownerId);
  }
  if (meta.visibility !== "list") return;
  if (!meta.friendsListId || !await db.friendList.findFirst({
    where: { id: meta.friendsListId, ownerId },
    select: { id: true },
  })) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Pick one of your friend lists" });
  }
}
