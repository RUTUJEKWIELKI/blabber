// Social layer helpers (Etap 3): post visibility, story audience,
// markdown-lite articles, word diff, thread splitting, birthdays and
// anniversaries, story element validation, domain verification and the
// LibreTranslate client. Pure helpers first (unit-tested in
// social.test.ts), then the defensive DB helpers the post feed uses.
//
// A missing audience is private. Never interpret migration failures,
// orphaned metadata or an unknown visibility as permission to publish.
import { isRestrictedPostLabel } from "@blabber/auth/content-policy";
import { readContentPreferences } from "./content-preferences";
import { containsMutedWord, viewerExclusions } from "./features";
import { isPostVisible } from "./post-visibility";
import { fetchWithTimeout, getBreaker } from "./resilience";

export type PostVisibility = "public" | "friends" | "closeFriends" | "list" | "onlyMe";
export type ReplyPolicy = "everyone" | "following" | "friends" | "nobody";
export type QuotePolicy = "everyone" | "nobody";
export type StoryAudience = "everyone" | "closeFriends" | "custom";

export const POST_VISIBILITIES: PostVisibility[] = ["public", "friends", "closeFriends", "list", "onlyMe"];
export const REPLY_POLICIES: ReplyPolicy[] = ["everyone", "following", "friends", "nobody"];

/** Canonical friendship pair order: userAId < userBId. */
export function friendshipPair(one: string, other: string): { userAId: string; userBId: string } {
  return one < other ? { userAId: one, userBId: other } : { userAId: other, userBId: one };
}

export type VisibilityContext = {
  viewerId: string;
  authorId: string;
  visibility: string | null | undefined;
  friendsListId?: string | null;
  /** Authors the viewer is accepted friends with. */
  friendAuthorIds: ReadonlySet<string>;
  /** Authors who marked the viewer as a close friend. */
  closeFriendAuthorIds: ReadonlySet<string>;
  /** Friend-list ids the viewer is a member of. */
  memberListIds: ReadonlySet<string>;
};

/** Who may see a post, given its PostMetaSocial visibility. */
export function canViewPost(ctx: VisibilityContext): boolean {
  if (ctx.viewerId === ctx.authorId) return true;
  switch (ctx.visibility) {
    case "public":
      return true;
    case "friends":
      return ctx.friendAuthorIds.has(ctx.authorId);
    case "closeFriends":
      return ctx.closeFriendAuthorIds.has(ctx.authorId);
    case "list":
      return Boolean(ctx.friendsListId) && ctx.memberListIds.has(ctx.friendsListId as string);
    case "onlyMe":
      return false;
    default:
      // Unknown future value: fail closed rather than leak.
      return false;
  }
}

export type AudienceContext = {
  viewerId: string;
  authorId: string;
  audience: string | null | undefined;
  customAudience?: unknown;
  /** Authors who marked the viewer as a close friend. */
  closeFriendAuthorIds: ReadonlySet<string>;
  /** Accepted co-authors always see the story. */
  coAuthorIds?: ReadonlySet<string>;
};

/** Who may see a story, given its StoryMeta audience. */
export function canViewStory(ctx: AudienceContext): boolean {
  if (ctx.viewerId === ctx.authorId) return true;
  if (ctx.coAuthorIds?.has(ctx.viewerId)) return true;
  switch (ctx.audience) {
    case undefined:
    case null:
    case "everyone":
      return true;
    case "closeFriends":
      return ctx.closeFriendAuthorIds.has(ctx.authorId);
    case "custom":
      return Array.isArray(ctx.customAudience) && ctx.customAudience.includes(ctx.viewerId);
    default:
      return false;
  }
}

/** Reply/quote policy check. `following` = viewer follows the author. */
export function policyAllows(input: {
  policy: string | null | undefined;
  viewerId: string;
  authorId: string;
  viewerFollowsAuthor: boolean;
  viewerIsFriend: boolean;
}): boolean {
  if (input.viewerId === input.authorId) return true;
  switch (input.policy) {
    case undefined:
    case null:
    case "everyone":
      return true;
    case "following":
      return input.viewerFollowsAuthor;
    case "friends":
      return input.viewerIsFriend;
    case "nobody":
      return false;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Markdown-lite (articles). Deliberately tiny: headings, bold, italic,
// inline code, code blocks, lists, quotes and http(s) links. Everything
// is HTML-escaped first; the only tags emitted are the ones built here.
// ---------------------------------------------------------------------------

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(escaped: string): string {
  // Code spans first, parked behind placeholders so markup inside stays raw.
  const codeSpans: string[] = [];
  let out = escaped.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    codeSpans.push(`<code>${code}</code>`);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });
  // Links: only http/https, no quotes/spaces in the URL (already escaped,
  // so a raw " cannot break out of the attribute).
  out = out.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${url}" target="_blank" rel="noreferrer noopener">${label}</a>`;
  });
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  out = out.replace(/\u0000(\d+)\u0000/g, (_m, index: string) => codeSpans[Number(index)] ?? "");
  return out;
}

/** Render markdown-lite to a safe HTML string (see grammar above). */
export function renderMarkdownLite(source: string): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const html: string[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];
  let code: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length) html.push(`<p>${renderInline(escapeHtml(paragraph.join(" ")))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) {
      const tag = list.ordered ? "ol" : "ul";
      html.push(`<${tag}>${list.items.map((item) => `<li>${renderInline(escapeHtml(item))}</li>`).join("")}</${tag}>`);
    }
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) html.push(`<blockquote><p>${renderInline(escapeHtml(quote.join(" ")))}</p></blockquote>`);
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    if (code !== null) {
      if (/^```/.test(line.trim())) {
        html.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (/^```/.test(line.trim())) {
      flushAll();
      code = [];
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushAll();
      const level = heading[1]!.length + 2; // # -> h3 inside a post card
      html.push(`<h${level}>${renderInline(escapeHtml(heading[2]!.trim()))}</h${level}>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      flushParagraph();
      flushList();
      quote.push(line.replace(/^>\s?/, ""));
      continue;
    }
    const unordered = line.match(/^\s*[-*]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      flushQuote();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, items: [] };
      }
      list.items.push((unordered ?? ordered)![1]!.trim());
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }
  if (code !== null) html.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
  flushAll();
  return html.join("\n");
}

/** Whole minutes to read, at ~200 words per minute, minimum 1. */
export function readingTimeMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

// ---------------------------------------------------------------------------
// Thread splitting: long text -> post-sized parts, preferring paragraph,
// then sentence, then word boundaries. A single over-long word is hard-cut.
// ---------------------------------------------------------------------------

export function splitThread(text: string, maxLength = 280): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLength) return [clean];
  const parts: string[] = [];
  let rest = clean;
  while (rest.length > maxLength) {
    const window = rest.slice(0, maxLength + 1);
    let cut = window.lastIndexOf("\n\n");
    if (cut < maxLength * 0.4) cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("! "), window.lastIndexOf("? "));
    if (cut >= maxLength * 0.4) {
      cut += 1; // keep the sentence punctuation with its part
    } else {
      cut = window.lastIndexOf(" ");
      if (cut <= 0) cut = maxLength;
    }
    const part = rest.slice(0, cut).trim();
    if (part) parts.push(part);
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

// ---------------------------------------------------------------------------
// Word diff for edit history (LCS over whitespace-separated tokens).
// ---------------------------------------------------------------------------

export type DiffToken = { type: "same" | "add" | "remove"; text: string };

export function wordDiff(before: string, after: string): DiffToken[] {
  const a = before.split(/\s+/).filter(Boolean);
  const b = after.split(/\s+/).filter(Boolean);
  // Cap the DP table; post bodies are small, articles diff by paragraph
  // fallback below if either side is huge.
  if (a.length * b.length > 250_000) {
    return [
      ...(a.length ? [{ type: "remove" as const, text: a.join(" ") }] : []),
      ...(b.length ? [{ type: "add" as const, text: b.join(" ") }] : []),
    ];
  }
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const tokens: DiffToken[] = [];
  const push = (type: DiffToken["type"], word: string) => {
    const last = tokens[tokens.length - 1];
    if (last && last.type === type) last.text += ` ${word}`;
    else tokens.push({ type, text: word });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("same", a[i]!);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      push("remove", a[i]!);
      i += 1;
    } else {
      push("add", b[j]!);
      j += 1;
    }
  }
  while (i < a.length) push("remove", a[i++]!);
  while (j < b.length) push("add", b[j++]!);
  return tokens;
}

// ---------------------------------------------------------------------------
// Birthdays + friendship anniversaries.
// ---------------------------------------------------------------------------

export type BirthdayUser = {
  id: string;
  birthdayDay: number | null;
  birthdayMonth: number | null;
  showBirthday: boolean;
};

export type UpcomingBirthday = { userId: string; day: number; month: number; daysUntil: number; date: string };

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Birthdays in the next `withinDays` days, soonest first. Only users who
 * opted to show their birthday (showBirthday) are ever listed.
 */
export function upcomingBirthdays(users: BirthdayUser[], now: Date, withinDays = 30): UpcomingBirthday[] {
  const today = startOfDay(now);
  const out: UpcomingBirthday[] = [];
  for (const user of users) {
    if (!user.showBirthday || !user.birthdayDay || !user.birthdayMonth) continue;
    if (user.birthdayMonth < 1 || user.birthdayMonth > 12 || user.birthdayDay < 1 || user.birthdayDay > 31) continue;
    let next = new Date(today.getFullYear(), user.birthdayMonth - 1, user.birthdayDay);
    // Feb 29 on a non-leap year rolls to Mar 1 in Date; celebrate Mar 1.
    if (next.getTime() < today.getTime()) {
      next = new Date(today.getFullYear() + 1, user.birthdayMonth - 1, user.birthdayDay);
    }
    const daysUntil = Math.round((next.getTime() - today.getTime()) / DAY_MS);
    if (daysUntil <= withinDays) {
      out.push({ userId: user.id, day: user.birthdayDay, month: user.birthdayMonth, daysUntil, date: next.toISOString() });
    }
  }
  return out.sort((x, y) => x.daysUntil - y.daysUntil);
}

/** Whole years of friendship completed by `now` (0 before the first year). */
export function friendshipYears(since: Date, now: Date): number {
  let years = now.getFullYear() - since.getFullYear();
  const anniversaryThisYear = new Date(now.getFullYear(), since.getMonth(), since.getDate());
  if (startOfDay(now).getTime() < anniversaryThisYear.getTime()) years -= 1;
  return Math.max(0, years);
}

/** Days until the next friendship anniversary (0 = today). */
export function daysUntilAnniversary(since: Date, now: Date): number {
  const today = startOfDay(now);
  let next = new Date(today.getFullYear(), since.getMonth(), since.getDate());
  if (next.getTime() < today.getTime()) next = new Date(today.getFullYear() + 1, since.getMonth(), since.getDate());
  return Math.round((next.getTime() - today.getTime()) / DAY_MS);
}

// ---------------------------------------------------------------------------
// Story editor elements. Coordinates are percentages of the canvas
// (x/y 0-100), so the viewer can render at any size.
// ---------------------------------------------------------------------------

export const STORY_BACKGROUNDS = ["green", "clay", "ink", "paper", "ochre", "slate"] as const;
export const STORY_DRAW_COLORS = ["#ffffff", "#1c2420", "#2e6b4f", "#9a3b1e", "#c98a1b", "#31506b"] as const;

export type StoryElement =
  | { id: string; type: "text"; text: string; x: number; y: number; size: number }
  | { id: string; type: "sticker"; emoji: string; x: number; y: number; size: number }
  | { id: string; type: "drawing"; color: string; width: number; points: Array<[number, number]> }
  | { id: string; type: "poll"; question: string; options: string[]; x: number; y: number }
  | { id: string; type: "quiz"; question: string; options: string[]; correctIndex: number; x: number; y: number }
  | { id: string; type: "question"; prompt: string; x: number; y: number }
  | { id: string; type: "countdown"; label: string; endsAt: string; x: number; y: number };

const clamp = (value: unknown, min: number, max: number, fallback: number) => {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
};
const cleanText = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/**
 * Validate + normalize untrusted story elements from the editor.
 * Invalid elements are dropped, never stored as-is.
 */
export function validateStoryElements(input: unknown): StoryElement[] {
  if (!Array.isArray(input)) return [];
  const out: StoryElement[] = [];
  for (const raw of input.slice(0, 30)) {
    if (!raw || typeof raw !== "object") continue;
    const el = raw as Record<string, unknown>;
    const id = cleanText(el.id, 40) || `el-${out.length + 1}`;
    const x = clamp(el.x, 0, 100, 50);
    const y = clamp(el.y, 0, 100, 50);
    switch (el.type) {
      case "text": {
        const text = cleanText(el.text, 200);
        if (text) out.push({ id, type: "text", text, x, y, size: clamp(el.size, 12, 64, 24) });
        break;
      }
      case "sticker": {
        const emoji = cleanText(el.emoji, 8);
        if (emoji) out.push({ id, type: "sticker", emoji, x, y, size: clamp(el.size, 16, 96, 40) });
        break;
      }
      case "drawing": {
        const color = (STORY_DRAW_COLORS as readonly string[]).includes(String(el.color))
          ? String(el.color)
          : STORY_DRAW_COLORS[0];
        const points = (Array.isArray(el.points) ? el.points : [])
          .slice(0, 600)
          .filter(
            (p): p is [number, number] =>
              Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === "number" && Number.isFinite(n)),
          )
          .map((p) => [clamp(p[0], 0, 100, 0), clamp(p[1], 0, 100, 0)] as [number, number]);
        if (points.length >= 2) out.push({ id, type: "drawing", color, width: clamp(el.width, 1, 12, 4), points });
        break;
      }
      case "poll":
      case "quiz": {
        const question = cleanText(el.question, 140);
        const options = (Array.isArray(el.options) ? el.options : [])
          .map((option) => cleanText(option, 60))
          .filter(Boolean)
          .slice(0, 4);
        if (!question || options.length < 2) break;
        if (el.type === "poll") {
          out.push({ id, type: "poll", question, options, x, y });
        } else {
          const correctIndex = Math.trunc(clamp(el.correctIndex, 0, options.length - 1, 0));
          out.push({ id, type: "quiz", question, options, correctIndex, x, y });
        }
        break;
      }
      case "question": {
        const prompt = cleanText(el.prompt, 140);
        if (prompt) out.push({ id, type: "question", prompt, x, y });
        break;
      }
      case "countdown": {
        const label = cleanText(el.label, 80);
        const endsAt = typeof el.endsAt === "string" ? new Date(el.endsAt) : null;
        if (label && endsAt && !Number.isNaN(endsAt.getTime())) {
          out.push({ id, type: "countdown", label, endsAt: endsAt.toISOString(), x, y });
        }
        break;
      }
      default:
        break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Keep existing imports stable while isolating the network and proof rules.
export { domainTxtValue, isPrivateIp, normalizeDomain, verifyDomainToken } from "./domain-verification";

// ---------------------------------------------------------------------------
// LibreTranslate (optional). Without LIBRETRANSLATE_URL the feature is
// off and the UI hides the translate button entirely.
// ---------------------------------------------------------------------------

export function libreTranslateConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.LIBRETRANSLATE_URL?.trim());
}

export async function translateText(
  text: string,
  target: string,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<{ translated: string; detectedLanguage: string | null }> {
  const base = env.LIBRETRANSLATE_URL?.trim().replace(/\/$/, "");
  if (!base) throw new Error("LibreTranslate is not configured");
  // RC1: bounded + circuit-broken; the router degrades to
  // translated:null instead of a 502 when this throws.
  const data = await getBreaker("libretranslate", { failureThreshold: 3, resetMs: 60_000 }).run(
    async () => {
      const response = await fetchWithTimeout(
        fetchFn,
        `${base}/translate`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            q: text.slice(0, 5000),
            source: "auto",
            target,
            format: "text",
            ...(env.LIBRETRANSLATE_API_KEY ? { api_key: env.LIBRETRANSLATE_API_KEY } : {}),
          }),
        },
        10_000,
      );
      if (!response.ok) throw new Error(`LibreTranslate responded ${response.status}`);
      return (await response.json()) as {
        translatedText?: string;
        detectedLanguage?: { language?: string } | string;
      };
    },
  );
  if (!data.translatedText) throw new Error("LibreTranslate returned no translation");
  const detected =
    typeof data.detectedLanguage === "string"
      ? data.detectedLanguage
      : (data.detectedLanguage?.language ?? null);
  return { translated: data.translatedText, detectedLanguage: detected };
}

// ---------------------------------------------------------------------------
// Defensive DB helpers used by the post feed (routers/post.ts).
// ---------------------------------------------------------------------------

export function isMissingTableError(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  if (!err) return false;
  if (err.code === "P2021" || err.code === "P2022") return true;
  return /does not exist|no such table|relation .* does not exist|unknown model|not a function/i.test(
    String(err.message ?? ""),
  );
}

export type PostSocialMeta = {
  postId: string;
  authorId: string;
  visibility: string;
  friendsListId: string | null;
  kind: string;
  threadId: string | null;
  threadPosition: number | null;
  threadTotal: number | null;
  title: string | null;
  gallery: string[] | null;
  spoiler: boolean;
  contentWarning: string | null;
  replyPolicy: string;
  quotePolicy: string;
  language?: string | null;
  discussionClosed: boolean;
  bestReplyId: string | null;
};

export function serializePostMeta(row: any): PostSocialMeta {
  return {
    postId: row.postId,
    authorId: row.authorId,
    visibility: row.visibility ?? "onlyMe",
    friendsListId: row.friendsListId ?? null,
    kind: row.kind ?? "post",
    threadId: row.threadId ?? null,
    threadPosition: row.threadPosition ?? null,
    threadTotal: row.threadTotal ?? null,
    title: row.title ?? null,
    gallery: Array.isArray(row.gallery) ? row.gallery.filter((v: unknown) => typeof v === "string") : null,
    spoiler: Boolean(row.spoiler),
    contentWarning: row.contentWarning ?? null,
    replyPolicy: row.replyPolicy ?? "everyone",
    quotePolicy: row.quotePolicy ?? "everyone",
    ...(row.language ? { language: row.language } : {}),
    discussionClosed: Boolean(row.discussionClosed),
    bestReplyId: row.bestReplyId ?? null,
  };
}

// Do not implicitly select every Prisma scalar. A missing optional column
// aborts the whole PostgreSQL snapshot, including the batched post read.
export const postMetaFields = {
  postId: true, authorId: true, visibility: true, friendsListId: true,
  kind: true, threadId: true, threadPosition: true, threadTotal: true,
  title: true, gallery: true, spoiler: true, contentWarning: true,
  replyPolicy: true, quotePolicy: true, discussionClosed: true, bestReplyId: true,
} as const satisfies Record<Exclude<keyof PostSocialMeta, "language">, true>;

/** Meta rows for the given posts; empty map before the migration runs. */
export async function loadPostMetaMap(db: any, postIds: string[], includeLanguage = false): Promise<Map<string, PostSocialMeta>> {
  const map = new Map<string, PostSocialMeta>();
  if (!postIds.length) return map;
  try {
    const rows = await db.postMetaSocial.findMany({
      where: { postId: { in: postIds } },
      select: includeLanguage ? { ...postMetaFields, language: true } : postMetaFields,
    });
    for (const row of rows) map.set(row.postId, serializePostMeta(row));
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }
  return map;
}

export type ViewerSocialSets = {
  friendAuthorIds: Set<string>;
  closeFriendAuthorIds: Set<string>;
  memberListIds: Set<string>;
  memberListOwners: Map<string, string>;
};

/** Friendship/list sets for one viewer; empty before the migration runs. */
export async function loadViewerSocialSets(
  db: any,
  viewerId: string,
  scope?: { friendAuthors: string[]; listIds: string[] },
): Promise<ViewerSocialSets> {
  const sets: ViewerSocialSets = {
    friendAuthorIds: new Set(),
    closeFriendAuthorIds: new Set(),
    memberListIds: new Set(),
    memberListOwners: new Map(),
  };
  try {
    const [friendships, memberships] = await Promise.all([
      scope?.friendAuthors.length === 0 ? [] : db.friendship.findMany({
        where: { status: "accepted", OR: [
          { userAId: viewerId, ...(scope ? { userBId: { in: scope.friendAuthors } } : {}) },
          { userBId: viewerId, ...(scope ? { userAId: { in: scope.friendAuthors } } : {}) },
        ] },
        select: { userAId: true, userBId: true, closeByA: true, closeByB: true },
      }),
      scope?.listIds.length === 0 ? [] : db.friendListMember.findMany({
        where: { userId: viewerId, ...(scope ? { listId: { in: scope.listIds } } : {}) },
        select: { listId: true, list: { select: { ownerId: true } } },
      }),
    ]);
    for (const row of friendships) {
      const other = row.userAId === viewerId ? row.userBId : row.userAId;
      sets.friendAuthorIds.add(other);
      // The author marked the viewer close when the author's side flag is set.
      const authorMarkedViewer = row.userAId === viewerId ? row.closeByB : row.closeByA;
      if (authorMarkedViewer) sets.closeFriendAuthorIds.add(other);
    }
    for (const row of memberships) {
      sets.memberListIds.add(row.listId);
      sets.memberListOwners.set(row.listId, row.list.ownerId);
    }
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }
  return sets;
}

type AccessOptions = {
  /** Discovery preferences may only narrow the already-authorized audience. */
  recommended?: boolean;
  /** Only explicitly enabled recommendation language controls need this optional column. */
  includeLanguage?: boolean;
  /** Preview surfaces have no spoiler or warning reveal controls. */
  requirePreview?: boolean;
  /** Reserved for the owner's schedule manager, never an embedded post. */
  scheduledOwnerIds?: ReadonlySet<string>;
  /** A hint for callers already inside a transaction, never reused across snapshots. */
  exclusions?: Awaited<ReturnType<typeof viewerExclusions>>;
};

// Do not compare updatedAt: views and pinning change that timestamp too.
// Compare the exact content and references already fetched for rendering.
const publishedFields = {
  id: true, authorId: true, parentId: true, quotedPostId: true, content: true,
  imageUrl: true, imageAlt: true, linkUrl: true, linkTitle: true, linkDescription: true, linkImage: true,
} as const;
const fieldNames = Object.keys(publishedFields) as (keyof typeof publishedFields)[];

type AccessRow = Record<keyof typeof publishedFields, string | null> & {
  id: string;
  authorId: string;
  content: string;
  scheduledAt: Date | null;
  deletedAt: Date | null;
  moderation: { postId: string } | null;
  author: { isPrivate: boolean; suspendedUntil: Date | null };
};

type Decision = { row: AccessRow; meta: PostSocialMeta | null; threadKeys?: string[] };

/**
 * Read fresh policy inputs in batches. A reply is never more public than
 * its parent, and a thread part cannot outlive its root. Quotes are
 * independent posts: their embedded targets are checked separately.
 * Ancestors are never returned as an incidental result of checking a leaf.
 */
async function resolvePostAccess(
  db: any,
  viewerId: string,
  ids: readonly string[],
  options: AccessOptions,
): Promise<Map<string, Decision>> {
  if (!viewerId || !ids.length) return new Map();
  // A full Prisma client can start a snapshot; an interactive transaction
  // client cannot and must use its enclosing transaction. No stale exclusions
  // from a previous snapshot can authorize new candidate content.
  if (typeof db.$transaction === "function") {
    return db.$transaction(
      (tx: any) => resolveInSnapshot(tx, viewerId, ids, { ...options, exclusions: undefined }),
      { isolationLevel: "RepeatableRead" },
    );
  }
  return resolveInSnapshot(db, viewerId, ids, options);
}

async function resolveInSnapshot(
  db: any,
  viewerId: string,
  ids: readonly string[],
  options: AccessOptions,
): Promise<Map<string, Decision>> {
  const requested = new Set(ids.filter(Boolean));
  const result = new Map<string, Decision>();
  if (!viewerId || !requested.size) return result;
  const now = new Date();
  const records = new Map<string, Decision>();
  const visited = new Set<string>();
  let pending = requested;
  // Products currently allow one level of replies. A fixed depth protects
  // against malformed chains, and unresolved dependencies always deny.
  for (let depth = 0; depth < 5 && pending.size; depth++) {
    const batch = [...pending].filter((id) => !visited.has(id));
    if (!batch.length) break;
    for (const id of batch) visited.add(id);
    const [rows, metaById]: [AccessRow[], Map<string, PostSocialMeta>] = await Promise.all([
      db.post.findMany({
        where: { id: { in: batch } },
        select: {
          ...publishedFields, scheduledAt: true, deletedAt: true,
          moderation: { select: { postId: true } },
          author: { select: { isPrivate: true, suspendedUntil: true } },
        },
      }),
      loadPostMetaMap(db, batch, options.includeLanguage),
    ]);
    pending = new Set();
    for (const row of rows) {
      const meta = metaById.get(row.id) ?? null;
      if (meta && meta.authorId !== row.authorId) continue;
      records.set(row.id, { row, meta });
      if (row.parentId) pending.add(row.parentId);
      if (meta?.threadId && meta.threadId !== row.id) pending.add(meta.threadId);
      if (meta?.bestReplyId && requested.has(row.id)) pending.add(meta.bestReplyId);
    }
  }
  if (!records.size) return result;
  // Restrict policy reads to every resolved dependency, not just displayed
  // posts. A restricted parent, series root or pinned reply still counts.
  const authors = new Set<string>();
  const privateAuthors = new Set<string>();
  const friendAuthors = new Set<string>();
  const lists = new Set<string>();
  for (const { row, meta } of records.values()) {
    authors.add(row.authorId);
    if (row.authorId === viewerId) continue;
    if (row.author?.isPrivate !== false) privateAuthors.add(row.authorId);
    if (meta?.visibility === "friends" || meta?.visibility === "closeFriends") friendAuthors.add(row.authorId);
    if (meta?.visibility === "list" && meta.friendsListId) lists.add(meta.friendsListId);
  }
  const authorIds = [...authors];
  // Preview surfaces already omit every warning. Normal pages issue at most
  // one preferences lookup per snapshot, and none on an unflagged timeline.
  const hasWarnings = !options.requirePreview && [...records.values()].some(({ meta }) => meta?.contentWarning);
  const [sets, exclusions, inactive, deleting, preferences] = await Promise.all([
    loadViewerSocialSets(db, viewerId, { friendAuthors: [...friendAuthors], listIds: [...lists] }),
    options.exclusions ?? viewerExclusions(db, viewerId, {
      authorIds, postIds: [...records.keys()], privateAuthorIds: [...privateAuthors],
    }),
    db.accountState.findMany({
      where: { userId: { in: authorIds }, deactivatedAt: { not: null } }, select: { userId: true },
    }),
    db.accountDeletion.findMany({
      where: { userId: { in: authorIds }, completedAt: null, cancelledAt: null }, select: { userId: true },
    }),
    hasWarnings ? readContentPreferences(db, viewerId) : null,
  ]);
  const excluded = new Set<string>(exclusions.authorIds);
  for (const { userId } of [...inactive, ...deleting]) excluded.add(userId);
  const hidden = new Set<string>(exclusions.hiddenPostIds);
  const following = new Set<string>(exclusions.followingIds);

  const decisions = new Map<string, boolean>();
  function allowed(id: string): boolean {
    if (decisions.has(id)) return decisions.get(id)!;
    decisions.set(id, false); // includes cyclic references
    const record = records.get(id);
    if (!record) return false;
    const { row, meta } = record;
    // A warning/reveal preference never grants access to an adult-labeled post.
    // Apply this before checking owners, ancestors, reply counts or previews.
    if (!isPostVisible(row) || isRestrictedPostLabel({ content: row.content, title: meta?.title, contentWarning: meta?.contentWarning })) return false;
    if (meta?.contentWarning && (preferences?.display === "hide" ||
        (options.recommended && preferences?.recommendations === "less"))) return false;
    if (!row.author || excluded.has(row.authorId) || hidden.has(id) ||
        row.deletedAt !== null || row.moderation !== null ||
        (row.author.suspendedUntil && row.author.suspendedUntil > now)) return false;
    // Wall-clock due is not publication. Only the worker or publishNow
    // can release a queued post by atomically clearing scheduledAt.
    if (row.scheduledAt !== null &&
        !(row.authorId === viewerId && options.scheduledOwnerIds?.has(id) && !options.requirePreview)) return false;
    if (options.requirePreview && (!meta || meta.spoiler || meta.contentWarning)) return false;
    if (row.authorId !== viewerId) {
      if (row.author.isPrivate !== false && !following.has(row.authorId)) return false;
      if (containsMutedWord(row.content, exclusions.mutedWords)) return false;
      if (meta?.visibility === "list" &&
          (!meta.friendsListId || sets.memberListOwners.get(meta.friendsListId) !== row.authorId)) return false;
    }
    if (!canViewPost({
      viewerId, authorId: row.authorId, visibility: meta?.visibility,
      friendsListId: meta?.friendsListId, ...sets,
    })) return false;
    if (row.parentId && !allowed(row.parentId)) return false;
    if (meta?.threadId && meta.threadId !== id &&
        (records.get(meta.threadId)?.row.authorId !== row.authorId || !allowed(meta.threadId))) return false;
    decisions.set(id, true);
    return true;
  }
  for (const id of requested) {
    if (!allowed(id)) continue;
    const { row, meta } = records.get(id)!;
    // A pin is not authority to disclose a reply's ID or list membership.
    const best = meta?.bestReplyId;
    // Only trace a thread after the policy authorized every dependency.
    // Follow parent edges and series roots, never a quote into a different
    // conversation. Preserve old mute keys on individual series parts.
    const threadKeys: string[] = [];
    if (options.requirePreview) {
      let key = id;
      while (key && !threadKeys.includes(key)) {
        threadKeys.push(key);
        const item = records.get(key)!;
        key = item.row.parentId ?? item.meta?.threadId ?? "";
      }
    }
    result.set(id, { row, threadKeys, meta: meta && {
      ...meta,
      friendsListId: row.authorId === viewerId ? meta.friendsListId : null,
      bestReplyId: best && records.get(best)?.row.parentId === id && allowed(best) ? best : null,
    } });
  }
  return result;
}

export async function readablePostIds(
  db: any,
  viewerId: string,
  ids: readonly string[],
  options: AccessOptions = {},
): Promise<Set<string>> {
  return new Set((await resolvePostAccess(db, viewerId, ids, options)).keys());
}

/** Return only the fields needed for an already authorized preview. */
export async function readablePostPreviews(
  db: any,
  viewerId: string,
  ids: readonly string[],
  options: Pick<AccessOptions, "exclusions"> = {},
): Promise<Map<string, { id: string; content: string; parentId: string | null; threadKeys: string[] }>> {
  const allowed = await resolvePostAccess(db, viewerId, ids, { ...options, requirePreview: true });
  const previews = new Map<string, { id: string; content: string; parentId: string | null; threadKeys: string[] }>();
  for (const [id, { row, threadKeys }] of allowed) {
    previews.set(id, { id, content: row.content, parentId: row.parentId, threadKeys: threadKeys ?? [id] });
  }
  return previews;
}

/** Never attach fresh permission to stale content or a different author. */
export async function filterPostsByVisibility<T extends { id: string; authorId: string }>(
  db: any,
  posts: T[],
  viewerId: string,
  options: AccessOptions = {},
): Promise<Array<T & { _social: PostSocialMeta | null }>> {
  const allowed = await resolvePostAccess(db, viewerId, posts.map((post) => post.id), options);
  const out: Array<T & { _social: PostSocialMeta | null }> = [];
  for (const post of posts) {
    const decision = allowed.get(post.id);
    if (!decision || decision.row.authorId !== post.authorId || !isPostVisible(post as never)) continue;
    const candidate: Partial<Record<keyof typeof publishedFields, unknown>> = post;
    if (fieldNames.some((field) => field in candidate && candidate[field] !== decision.row[field])) continue;
    out.push({ ...post, _social: decision.meta });
  }
  return out;
}

/** Check read access before evaluating more restrictive reply/quote rules. */
export async function checkPostPolicy(
  db: any,
  input: { postId: string; authorId: string; viewerId: string; kind: "reply" | "quote" },
): Promise<string | null> {
  const access = await resolvePostAccess(db, input.viewerId, [input.postId], {});
  const target = access.get(input.postId);
  if (!target || target.row.authorId !== input.authorId) return "That post does not exist";
  if (input.viewerId === input.authorId) return null;
  const meta = target.meta;
  if (!meta) return "That post does not exist";
  if (input.kind === "reply" && meta.discussionClosed) return "Discussion is closed";
  const policy = input.kind === "reply" ? meta.replyPolicy : meta.quotePolicy;
  if (!policy || policy === "everyone") return null;
  if (policy === "nobody") {
    return input.kind === "reply" ? "Replies are turned off for this post" : "Quoting is turned off for this post";
  }
  const [follow, sets] = await Promise.all([
    policy === "following" ? db.follow.findUnique({
      where: { followerId_followingId: { followerId: input.viewerId, followingId: input.authorId } },
      select: { followerId: true },
    }) : null,
    loadViewerSocialSets(db, input.viewerId, {
      friendAuthors: policy === "friends" ? [input.authorId] : [], listIds: [],
    }),
  ]);
  const allowed = policyAllows({
    policy,
    viewerId: input.viewerId,
    authorId: input.authorId,
    viewerFollowsAuthor: Boolean(follow),
    viewerIsFriend: sets.friendAuthorIds.has(input.authorId),
  });
  return allowed ? null : input.kind === "reply" ? "Replies are limited for this post" : "Quoting is limited for this post";
}
