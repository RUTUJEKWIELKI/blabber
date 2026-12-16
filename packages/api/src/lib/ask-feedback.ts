import type { Context } from "../context";
import { plainTextSnippet } from "./text";
import { mutedThreadKeys } from "./notifications";
import { VISIBLE_POST_WHERE } from "./post-visibility";
import { filterPostsByVisibility, loadPostMetaMap } from "./social";

// The composer adds exactly this prefix. A tag in the middle of a post,
// an empty template or a reply is not a request for feedback.
export function isAskQuestion(post: { parentId: string | null; content: string }) {
  return post.parentId === null && /^#ask\s+\S/iu.test(post.content);
}

/** Opt-in, recent, bounded. "Open" means no answer selected, not zero replies. */
export async function askFeedback(
  db: Context["db"], me: string, mode: "respond" | "mine",
) {
  return db.$transaction(async tx => {
    const mine = mode === "mine";
    const candidates = await tx.post.findMany({
      where: {
        ...VISIBLE_POST_WHERE, parentId: null, scheduledAt: null,
        content: { startsWith: "#ask", mode: "insensitive" },
        ...(mine ? { authorId: me } : { authorId: { not: me }, author: { isPrivate: false } }),
      },
      select: {
        id: true, authorId: true, content: true, parentId: true,
        createdAt: true, deletedAt: true, moderation: { select: { postId: true } },
        author: { select: { name: true, isPrivate: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 150,
    });
    const questions = candidates.filter(isAskQuestion);
    const ids = questions.map(post => post.id);
    // A masked answer (e.g. by a blocked author) must not put an already
    // resolved question back into discovery. Never return the raw pin.
    const [visible, originals, muted] = await Promise.all([
      filterPostsByVisibility(tx, questions, me, { requirePreview: true }),
      loadPostMetaMap(tx, ids),
      mine ? new Set<string>() : mutedThreadKeys(tx, me, ids),
    ]);
    const items = [];
    for (const post of visible) {
      const meta = post._social;
      if (!meta || meta.kind !== "post" || meta.threadId || meta.discussionClosed ||
          meta.replyPolicy === "nobody" || meta.visibility === "onlyMe" || meta.bestReplyId) continue;
      if (mine) {
        if (post.authorId !== me) continue;
      } else {
        const original = originals.get(post.id);
        if (!original || original.bestReplyId || muted.has(post.id) || post.authorId === me ||
            post.author.isPrivate || meta.visibility !== "public" || meta.replyPolicy !== "everyone") continue;
      }
      items.push({
        id: post.id, content: plainTextSnippet(post.content, 280), authorName: post.author.name, createdAt: post.createdAt.toISOString(),
        // Let the owner clear an obsolete selection without disclosing the
        // reply ID or changing who is allowed to see the question.
        staleSelection: mine && Boolean(originals.get(post.id)?.bestReplyId),
      });
      if (items.length >= 20) break;
    }
    return { items };
  }, { isolationLevel: "RepeatableRead" });
}
