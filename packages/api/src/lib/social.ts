// Social layer helpers (Etap 3): post visibility, story audience,
// markdown-lite articles, word diff, thread splitting, birthdays and
// anniversaries, story element validation, domain verification and the
// LibreTranslate client. Pure helpers first (unit-tested in
// social.test.ts), then the defensive DB helpers the post feed uses.
//
// Defensive rule: before the social migration runs, the side tables do
// not exist and every post must behave as a plain public post. Only
// "table does not exist" errors fail open that way; any other error is
// rethrown so a real bug never silently leaks friends-only posts.

import { invisiblePostIds, isPostVisible } from "./post-visibility";

import { fetchWithTimeout, getBreaker, withTimeout } from "./resilience";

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
    case undefined:
    case null:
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
// Domain verification (Profile 3.0). The owner publishes the token as a
// DNS TXT record `incommon-verify=<token>` on the domain (or the
// _incommon-verify subdomain), or as <meta name="incommon-verify">.
// ---------------------------------------------------------------------------

export function normalizeDomain(input: string): string | null {
  const value = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) return null;
  if (value.endsWith(".local") || value.endsWith(".internal") || value === "localhost") return null;
  return value;
}

export function domainTxtValue(token: string): string {
  return `incommon-verify=${token}`;
}

/** True for loopback/private/link-local/reserved IPs (SSRF guard). */
export function isPrivateIp(ip: string): boolean {
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) return true;
  if (lower.startsWith("::ffff:")) return isPrivateIp(lower.slice(7));
  return false;
}

/**
 * Live domain check: DNS TXT first, then the metatag over HTTPS with an
 * SSRF guard (every resolved address must be public, redirects are not
 * followed, body read is capped). Returns which method matched.
 */
export async function verifyDomainToken(
  domain: string,
  token: string,
  deps: {
    resolveTxt?: (name: string) => Promise<string[][]>;
    lookupAll?: (name: string) => Promise<Array<{ address: string }>>;
    fetchFn?: typeof fetch;
  } = {},
): Promise<{ verified: boolean; method: "dns" | "metatag" | null }> {
  const expected = domainTxtValue(token);
  const resolveTxt =
    deps.resolveTxt ??
    (async (name: string) => {
      const dns = await import("node:dns/promises");
      return dns.resolveTxt(name);
    });
  for (const name of [domain, `_incommon-verify.${domain}`]) {
    try {
      const records = await withTimeout(resolveTxt(name), 5_000, "dns txt");
      if (records.some((chunks) => chunks.join("").trim() === expected)) {
        return { verified: true, method: "dns" };
      }
    } catch {
      // No TXT record (or NXDOMAIN): fall through to the metatag check.
    }
  }
  try {
    const lookupAll =
      deps.lookupAll ??
      (async (name: string) => {
        const dns = await import("node:dns/promises");
        return dns.lookup(name, { all: true });
      });
    const addresses = await withTimeout(lookupAll(domain), 5_000, "dns lookup");
    if (!addresses.length || addresses.some((row) => isPrivateIp(row.address))) {
      return { verified: false, method: null };
    }
    const fetchFn = deps.fetchFn ?? fetch;
    const response = await fetchFn(`https://${domain}/`, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: { "user-agent": "incommon-domain-verify/1.0" },
    });
    if (!response.ok) return { verified: false, method: null };
    const body = (await response.text()).slice(0, 256 * 1024);
    const meta = body.match(/<meta[^>]+name=["']incommon-verify["'][^>]*>/i)?.[0] ?? "";
    const content = meta.match(/content=["']([^"']+)["']/i)?.[1]?.trim();
    if (content === token) return { verified: true, method: "metatag" };
  } catch {
    // Network/TLS failure: not verified, owner can retry.
  }
  return { verified: false, method: null };
}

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
  discussionClosed: boolean;
  bestReplyId: string | null;
};

export function serializePostMeta(row: any): PostSocialMeta {
  return {
    postId: row.postId,
    authorId: row.authorId,
    visibility: row.visibility ?? "public",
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
    discussionClosed: Boolean(row.discussionClosed),
    bestReplyId: row.bestReplyId ?? null,
  };
}

/** Meta rows for the given posts; empty map before the migration runs. */
export async function loadPostMetaMap(db: any, postIds: string[]): Promise<Map<string, PostSocialMeta>> {
  const map = new Map<string, PostSocialMeta>();
  if (!postIds.length) return map;
  try {
    const rows = await db.postMetaSocial.findMany({ where: { postId: { in: postIds } } });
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
};

/** Friendship/list sets for one viewer; empty before the migration runs. */
export async function loadViewerSocialSets(db: any, viewerId: string): Promise<ViewerSocialSets> {
  const sets: ViewerSocialSets = {
    friendAuthorIds: new Set(),
    closeFriendAuthorIds: new Set(),
    memberListIds: new Set(),
  };
  try {
    const [friendships, memberships] = await Promise.all([
      db.friendship.findMany({
        where: { status: "accepted", OR: [{ userAId: viewerId }, { userBId: viewerId }] },
        select: { userAId: true, userBId: true, closeByA: true, closeByB: true },
      }),
      db.friendListMember.findMany({ where: { userId: viewerId }, select: { listId: true } }),
    ]);
    for (const row of friendships) {
      const other = row.userAId === viewerId ? row.userBId : row.userAId;
      sets.friendAuthorIds.add(other);
      // The author marked the viewer close when the author's side flag is set.
      const authorMarkedViewer = row.userAId === viewerId ? row.closeByB : row.closeByA;
      if (authorMarkedViewer) sets.closeFriendAuthorIds.add(other);
    }
    for (const row of memberships) sets.memberListIds.add(row.listId);
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }
  return sets;
}

/**
 * Attach `_social` meta to post rows and drop the ones the viewer may
 * not see. Posts without a meta row are public (legacy + pre-migration).
 * Beta 1: admin-hidden and soft-deleted posts are dropped for everyone
 * (including the author — the trash/admin panel are the only places
 * they remain visible), even when the caller's query forgot the
 * VISIBLE_POST_WHERE fragment.
 */
export async function filterPostsByVisibility<T extends { id: string; authorId: string }>(
  db: any,
  posts: T[],
  viewerId: string,
): Promise<Array<T & { _social: PostSocialMeta | null }>> {
  if (!posts.length) return [];
  const [metaMap, sets, invisible] = await Promise.all([
    loadPostMetaMap(db, posts.map((post) => post.id)),
    loadViewerSocialSets(db, viewerId),
    invisiblePostIds(db, posts.map((post) => post.id)),
  ]);
  const out: Array<T & { _social: PostSocialMeta | null }> = [];
  for (const post of posts) {
    if (invisible.has(post.id) || !isPostVisible(post as never)) continue;
    const meta = metaMap.get(post.id) ?? null;
    const visible = canViewPost({
      viewerId,
      authorId: post.authorId,
      visibility: meta?.visibility,
      friendsListId: meta?.friendsListId,
      ...sets,
    });
    if (visible) out.push({ ...post, _social: meta });
  }
  return out;
}

/**
 * Reply/quote gate for routers/post.ts create. Returns a refusal reason
 * or null when allowed. Missing tables = allowed (pre-migration).
 */
export async function checkPostPolicy(
  db: any,
  input: { postId: string; authorId: string; viewerId: string; kind: "reply" | "quote" },
): Promise<string | null> {
  const invisible = await invisiblePostIds(db, [input.postId]);
  if (invisible.has(input.postId)) return "That post does not exist";
  if (input.viewerId === input.authorId) return null;
  let meta: PostSocialMeta | null = null;
  try {
    const row = await db.postMetaSocial.findUnique({ where: { postId: input.postId } });
    meta = row ? serializePostMeta(row) : null;
  } catch (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  if (!meta) return null;
  if (input.kind === "reply" && meta.discussionClosed) return "Discussion is closed";
  const policy = input.kind === "reply" ? meta.replyPolicy : meta.quotePolicy;
  if (!policy || policy === "everyone") return null;
  if (policy === "nobody") {
    return input.kind === "reply" ? "Replies are turned off for this post" : "Quoting is turned off for this post";
  }
  const [follow, sets] = await Promise.all([
    db.follow.findUnique({
      where: { followerId_followingId: { followerId: input.viewerId, followingId: input.authorId } },
      select: { followerId: true },
    }),
    loadViewerSocialSets(db, input.viewerId),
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
