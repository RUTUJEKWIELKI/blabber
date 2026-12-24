/**
 * Public platform surfaces for incommon: link previews, sitemap, robots,
 * RSS / JSON feeds, explore & tag share pages and health.
 *
 * Like embed.ts these routes are unauthenticated and expose ONLY public
 * data: posts/profiles of private accounts (User.isPrivate) and posts
 * pending publication (non-null Post.scheduledAt) are never shown. Never
 * email, date of birth, gender or phone number. See docs/embeds.md.
 */

import { plainTextSnippet, richTextToPlainText } from "@blabber/api/lib/text";
import { violatesContentPolicy } from "@blabber/auth/content-policy";
import { escapeHtml, renderSharePage, truncate, type FastifyLike, type Reply, type Request } from "./embed";
import { OG_IMAGE_REVISION, OG_MIME, renderOgPng } from "./og-png";
import { checkServices, overallStatus } from "./health-services";
import {
  requestLanguage,
  translateServer,
  type ServerMessageKey,
  type SupportedLanguage,
} from "./i18n";
import { replyAlreadySent } from "./maintenance";
import {
  publicAccounts,
  publicPostIds,
  publicationSelect,
  readPublic,
  type PublicReader,
  type PublicSnapshot,
} from "./public-access";

export const SERVER_VERSION = "0.1.0";
const SITE_NAME = "incommon";
const STARTED_AT = Date.now();

export type PlatformOptions = {
  db: PublicReader;
  /** Public origin of the web app, e.g. https://incommon.example (CORS_ORIGIN) */
  webOrigin: string;
  /** Public origin of this server, e.g. https://api.incommon.example (BETTER_AUTH_URL) */
  serverOrigin: string;
  version?: string;
  startedAt?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchFn?: typeof fetch;
  now?: () => Date;
};

function trimOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

/** Escape text for XML content/attributes, dropping characters XML forbids. */
export function escapeXml(value: string): string {
  // eslint-disable-next-line no-control-regex
  return escapeHtml(value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ""));
}

export function parseHashtags(content: string): string[] {
  const tags = new Set<string>();
  for (const match of content.matchAll(/#([\p{L}\p{N}_]{1,50})/gu)) {
    const tag = match[1]?.toLowerCase();
    if (tag && /[\p{L}_]/u.test(tag)) tags.add(tag);
  }
  return [...tags];
}

export function normalizeTag(value: string): string {
  return value.trim().replace(/^#+/, "").toLowerCase();
}

function isValidTag(tag: string): boolean {
  return /^[\p{L}\p{N}_]{1,50}$/u.test(tag) && /[\p{L}_]/u.test(tag);
}

/* ---------- 5. Link preview (SSRF-guarded) ---------- */

function isBlockedIpv4(a: number, b: number): boolean {
  return (
    a === 0 || // 0.0.0.0/8 "this host"
    a === 10 || // private
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local (cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 168) || // private
    (a === 100 && b >= 64 && b <= 127) || // CGNAT shared address space
    a >= 224 // multicast + reserved + broadcast
  );
}

function parseIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    nums.push(n);
  }
  return nums as [number, number, number, number];
}

/** Expand an IPv6 literal to 8 hextets, or null when malformed. */
function parseIpv6(host: string): number[] | null {
  let value = host;
  // Embedded IPv4 tail, e.g. ::ffff:127.0.0.1
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4 = parseIpv4(value.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    value = `${value.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const out: number[] = [];
    for (const part of side.split(":")) {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };
  const left = parseSide(halves[0] ?? "");
  const right = halves.length === 2 ? parseSide(halves[1] ?? "") : [];
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

function isBlockedIpv6(host: string): boolean {
  const h = parseIpv6(host);
  if (!h) return true; // malformed literal: refuse
  const [a, b, c, d, e, f, g, i] = h as [number, number, number, number, number, number, number, number];
  if (h.every((part) => part === 0)) return true; // :: unspecified
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0 && g === 0 && i === 1) return true; // ::1
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((a & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  // IPv4-mapped ::ffff:a.b.c.d — judge by the embedded IPv4 address.
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff) {
    return isBlockedIpv4(g >> 8, g & 0xff);
  }
  return false;
}

/**
 * True when a link-preview URL must not be fetched: non-http(s), embedded
 * credentials, localhost / *.local / single-label intranet names, and
 * private, loopback, link-local or reserved IP literals (IPv4 + IPv6).
 * Note: hostnames are not DNS-resolved here, so a public name resolving
 * to a private address (DNS rebinding) is out of scope for this check.
 */
export function isBlockedPreviewUrl(value: string): boolean {
  if (violatesContentPolicy(value)) return true;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return true;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return true;
  if (url.username || url.password) return true;

  let host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return true;

  // IPv6 literal (URL keeps the brackets in Node's hostname).
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
    if (host.includes("%")) return true; // zone ids, e.g. fe80::1%25eth0
    return isBlockedIpv6(host);
  }
  if (host.includes(":")) return isBlockedIpv6(host);

  const ipv4 = parseIpv4(host);
  if (ipv4) return isBlockedIpv4(ipv4[0], ipv4[1]);
  // WHATWG URL parsing normalises 0x7f000001 / 2130706433 / 0177.0.0.1 to
  // dotted decimal, so the check above covers those spellings too.

  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "local" || host.endsWith(".local")) return true;
  if (!host.includes(".")) return true; // intranet-style single label
  return false;
}

export type LinkPreview = {
  title: string | null;
  description: string | null;
  image: string | null;
  siteName: string | null;
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => safeCodePoint(Number(dec)))
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&");
}

function safeCodePoint(code: number): string {
  try {
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  } catch {
    return "";
  }
}

function cleanText(value: string | undefined, max: number): string | null {
  if (!value) return null;
  const clean = decodeEntities(value).replace(/\s+/g, " ").trim();
  return clean ? truncate(clean, max) : null;
}

/** Parse Open Graph (with Twitter Card / plain HTML fallbacks) from HTML. */
export function parseOpenGraph(html: string, baseUrl?: string): LinkPreview {
  const meta = new Map<string, string>();
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map<string, string>();
    for (const attr of tag[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      const name = attr[1]?.toLowerCase();
      if (name && !attrs.has(name)) attrs.set(name, attr[2] ?? attr[3] ?? attr[4] ?? "");
    }
    const key = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
    const content = attrs.get("content");
    if (key && content !== undefined && !meta.has(key)) meta.set(key, content);
  }

  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title =
    cleanText(meta.get("og:title"), 300) ??
    cleanText(meta.get("twitter:title"), 300) ??
    cleanText(titleTag?.replace(/<[^>]+>/g, " "), 300);
  const description =
    cleanText(meta.get("og:description"), 1000) ??
    cleanText(meta.get("twitter:description"), 1000) ??
    cleanText(meta.get("description"), 1000);

  let image: string | null = null;
  const rawImage = meta.get("og:image") ?? meta.get("og:image:url") ?? meta.get("twitter:image");
  if (rawImage) {
    try {
      const resolved = new URL(decodeEntities(rawImage.trim()), baseUrl);
      if (resolved.protocol === "http:" || resolved.protocol === "https:") image = resolved.toString();
    } catch {
      image = null;
    }
  }

  let siteName = cleanText(meta.get("og:site_name"), 200);
  if (!siteName && baseUrl) {
    try {
      siteName = new URL(baseUrl).hostname.replace(/^www\./, "") || null;
    } catch {
      siteName = null;
    }
  }
  return { title, description, image, siteName };
}

const PREVIEW_TIMEOUT_MS = 4000;
const PREVIEW_MAX_BYTES = 512 * 1024;
const PREVIEW_MAX_REDIRECTS = 3;

type PreviewResult =
  | { ok: true; finalUrl: string; preview: LinkPreview }
  | { ok: false; status: number; error: ServerMessageKey };

async function fetchLinkPreview(startUrl: string, fetchFn: typeof fetch): Promise<PreviewResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS);
  try {
    let current = startUrl;
    for (let hop = 0; hop <= PREVIEW_MAX_REDIRECTS; hop += 1) {
      if (isBlockedPreviewUrl(current)) return { ok: false, status: 400, error: "errorUrlNotAllowed" };
      const response = await fetchFn(current, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: "text/html",
          "user-agent": "incommon-link-preview/0.1 (+https://incommon.example)",
        },
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => undefined);
        if (!location) return { ok: false, status: 502, error: "errorUpstreamRedirect" };
        if (hop === PREVIEW_MAX_REDIRECTS) return { ok: false, status: 502, error: "errorTooManyRedirects" };
        let next: string;
        try {
          next = new URL(location, current).toString();
        } catch {
          return { ok: false, status: 502, error: "errorUpstreamRedirectInvalid" };
        }
        if (isBlockedPreviewUrl(next)) return { ok: false, status: 400, error: "errorUrlNotAllowed" };
        current = next;
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, status: 502, error: "errorUpstreamFailed" };
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (!/^text\/html\b/i.test(contentType)) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, status: 502, error: "errorUpstreamNotHtml" };
      }

      const bytes = await readLimited(response, PREVIEW_MAX_BYTES);
      const charset = contentType.match(/charset=([\w-]+)/i)?.[1] ?? "utf-8";
      let text: string;
      try {
        text = new TextDecoder(charset).decode(bytes);
      } catch {
        text = new TextDecoder("utf-8").decode(bytes);
      }
      const preview = parseOpenGraph(text, current);
      if (violatesContentPolicy(...Object.values(preview))) {
        return { ok: false, status: 400, error: "errorUrlNotAllowed" };
      }
      return { ok: true, finalUrl: current, preview };
    }
    return { ok: false, status: 502, error: "errorTooManyRedirects" };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, status: 504, error: "errorUpstreamTimeout" };
    }
    return { ok: false, status: 502, error: "errorUpstreamFailed" };
  } finally {
    clearTimeout(timer);
  }
}

/** Read at most `limit` bytes of the body stream, then stop. */
async function readLimited(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const room = limit - total;
      chunks.push(value.byteLength > room ? value.slice(0, room) : value);
      total += Math.min(value.byteLength, room);
      if (total >= limit) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/* ---------- public data access ---------- */

type FeedPost = {
  id: string;
  content: string;
  createdAt: Date;
  updatedAt: Date | null;
  author: { id: string; name: string; username: string | null; image: string | null };
};

const FEED_POST_SELECT = {
  ...publicationSelect,
  createdAt: true,
  updatedAt: true,
} as const;

/** Select bounded candidates; publicPostIds checks the account and audience. */
async function fetchFeedPosts(
  db: PublicSnapshot,
  now: Date,
  filter: { authorId?: string; tag?: string },
  take: number,
): Promise<FeedPost[]> {
  const rows = await db.post.findMany({
    where: {
      parentId: null,
      deletedAt: null,
      moderation: { is: null },
      author: { is: { isPrivate: false } },
      scheduledAt: null,
      ...(filter.authorId ? { authorId: filter.authorId } : {}),
      ...(filter.tag ? { content: { contains: "#" + filter.tag, mode: "insensitive" } } : {}),
    },
    select: FEED_POST_SELECT,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
  });
  const allowed = await publicPostIds(db, rows, now);
  const posts: FeedPost[] = [];
  for (const row of rows) {
    if (!allowed.has(row.id)) continue;
    if (filter.authorId && row.author.id !== filter.authorId) continue;
    posts.push({
      id: row.id,
      content: row.content,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      author: {
        id: row.author.id,
        name: row.author.name,
        username: row.author.username,
        image: row.author.image,
      },
    });
  }
  return posts;
}

async function fetchUserFeed(db: PublicSnapshot, username: string, now: Date) {
  const user = await db.user.findFirst({
    where: { username: username.replace(/^@/, "").toLowerCase() },
    select: { id: true, name: true, username: true, image: true, bio: true, isPrivate: true, suspendedUntil: true },
  });
  if (!user?.username || !(await publicAccounts(db, [user], now)).has(user.id)) return null;
  const posts = await fetchFeedPosts(db, now, { authorId: user.id }, 50);
  return { user: { ...user, username: user.username }, posts };
}

/* ---------- 60/61. Sitemap + robots ---------- */

export type SitemapEntry = { loc: string; lastmod?: Date | null };

export function renderSitemap(entries: SitemapEntry[]): string {
  const urls = entries
    .map((entry) => {
      const lastmod = entry.lastmod ? `\n    <lastmod>${entry.lastmod.toISOString()}</lastmod>` : "";
      return `  <url>\n    <loc>${escapeXml(entry.loc)}</loc>${lastmod}\n  </url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function renderRobots(serverOrigin: string): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /embed/",
    "Disallow: /oembed",
    "",
    `Sitemap: ${trimOrigin(serverOrigin)}/sitemap.xml`,
    "",
  ].join("\n");
}

/* ---------- 62. RSS 2.0 ---------- */

export type RssItem = { title: string; link: string; guid: string; pubDate: Date; description: string; author?: string };
export type RssChannel = { title: string; link: string; description: string; selfUrl: string; items: RssItem[]; language?: SupportedLanguage };

export function renderRss(channel: RssChannel): string {
  const e = escapeXml;
  const lastBuild = channel.items[0]?.pubDate ?? new Date();
  const items = channel.items
    .map((item) =>
      [
        "    <item>",
        `      <title>${e(item.title)}</title>`,
        `      <link>${e(item.link)}</link>`,
        `      <guid isPermaLink="true">${e(item.guid)}</guid>`,
        `      <pubDate>${item.pubDate.toUTCString()}</pubDate>`,
        item.author ? `      <dc:creator>${e(item.author)}</dc:creator>` : "",
        `      <description>${e(item.description)}</description>`,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>${e(channel.title)}</title>
    <link>${e(channel.link)}</link>
    <description>${e(channel.description)}</description>
    <language>${channel.language ?? "en"}</language>
    <lastBuildDate>${lastBuild.toUTCString()}</lastBuildDate>
    <atom:link href="${e(channel.selfUrl)}" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>
`;
}

function rssItems(posts: FeedPost[], web: string, server: string, language: SupportedLanguage): RssItem[] {
  return posts.map((post) => ({
    title: plainTextSnippet(post.content, 100) || translateServer(language, "postBy", { name: post.author.name }),
    link: `${web}/posts/${encodeURIComponent(post.id)}`,
    guid: `${server}/s/posts/${encodeURIComponent(post.id)}`,
    pubDate: post.createdAt,
    description: richTextToPlainText(post.content),
    author: post.author.username ? `${post.author.name} (@${post.author.username})` : post.author.name,
  }));
}

/* ---------- registration ---------- */

function sendJson(reply: Reply, status: number, body: unknown, cache = "no-store") {
  if (replyAlreadySent(reply)) return reply;
  return reply
    .status(status)
    .header("content-type", "application/json; charset=utf-8")
    .header("cache-control", cache)
    .send(JSON.stringify(body));
}

function sendText(reply: Reply, status: number, contentType: string, body: string, cache: string) {
  if (replyAlreadySent(reply)) return reply;
  return reply.status(status).header("content-type", contentType).header("cache-control", cache).send(body);
}

const PUBLIC_DATA_CACHE = "no-store";

export function registerPlatformRoutes(fastify: FastifyLike, options: PlatformOptions) {
  const web = trimOrigin(options.webOrigin);
  const server = trimOrigin(options.serverOrigin);
  const { db } = options;
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? (() => new Date());
  const startedAt = options.startedAt ?? STARTED_AT;
  const version = options.version ?? SERVER_VERSION;

  // Legacy clients may still request previews. Do not fetch a user-supplied
  // destination: the server cannot enforce a public-only network boundary.
  fastify.get("/link-preview", async (_req: Request, reply: Reply) => {
    reply.header("access-control-allow-origin", web).header("vary", "Origin");
    void fetchLinkPreview;
    return sendJson(reply, 503, { error: "link_preview_disabled" });
  });

  /* 60. Sitemap */
  fastify.get("/sitemap.xml", async (_req: Request, reply: Reply) => {
    const at = now();
    reply.header("cache-control", PUBLIC_DATA_CACHE);
    const { users, posts } = await readPublic(db, async (tx) => {
      const candidates = await tx.user.findMany({
        where: { username: { not: null }, isPrivate: false },
        select: { id: true, username: true, isPrivate: true, suspendedUntil: true, updatedAt: true },
        orderBy: { createdAt: "asc" },
        take: 5000,
      });
      const accounts = await publicAccounts(tx, candidates, at);
      return {
        users: candidates.filter((user) => accounts.has(user.id)),
        posts: await fetchFeedPosts(tx, at, {}, 500),
      };
    });
    // Only index published informational pages; unfinished legal drafts
    // deliberately remain outside the sitemap until approved.
    const entries: SitemapEntry[] = [
      { loc: web + "/" }, { loc: web + "/compare" }, { loc: web + "/changelog" },
      { loc: server + "/s/explore" },
    ];
    for (const user of users) {
      if (!user.username) continue;
      entries.push({
        loc: server + "/s/users/" + encodeURIComponent(user.username),
        lastmod: toDate(user.updatedAt),
      });
    }
    for (const post of posts) {
      entries.push({
        loc: `${server}/s/posts/${encodeURIComponent(post.id)}`,
        lastmod: post.updatedAt ?? post.createdAt,
      });
    }
    return sendText(reply, 200, "application/xml; charset=utf-8", renderSitemap(entries), PUBLIC_DATA_CACHE);
  });

  /* 61. Robots */
  fastify.get("/robots.txt", async (_req: Request, reply: Reply) =>
    sendText(reply, 200, "text/plain; charset=utf-8", renderRobots(server), "public, max-age=86400"));

  /* 62. RSS per user / per tag */
  fastify.get("/rss/users/:file", async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    const username = (req.params.file ?? "").replace(/\.xml$/, "");
    reply.header("cache-control", PUBLIC_DATA_CACHE);
    const feed = await readPublic(db, (tx) => fetchUserFeed(tx, username, now()));
    if (!feed) return sendText(reply, 404, "text/plain; charset=utf-8", translateServer(language, "errorNotFound"), "no-store");
    const { user, posts } = feed;
    const body = renderRss({
      title: `${user.name} (@${user.username}) · ${SITE_NAME}`,
      link: `${web}/users/${encodeURIComponent(user.id)}`,
      description: user.bio ? plainTextSnippet(user.bio, 300) : translateServer(language, "postsBy", { name: user.name }),
      selfUrl: `${server}/rss/users/${encodeURIComponent(user.username)}.xml`,
      items: rssItems(posts, web, server, language),
      language,
    });
    return sendText(reply, 200, "application/rss+xml; charset=utf-8", body, PUBLIC_DATA_CACHE);
  });

  fastify.get("/rss/tags/:file", async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    const tag = normalizeTag((req.params.file ?? "").replace(/\.xml$/, ""));
    if (!isValidTag(tag)) return sendText(reply, 404, "text/plain; charset=utf-8", translateServer(language, "errorNotFound"), "no-store");
    const at = now();
    // Hashtags live in post content; over-fetch then keep exact matches
    // so #tag does not pull in #taggy.
    reply.header("cache-control", PUBLIC_DATA_CACHE);
    const candidates = await readPublic(db, (tx) => fetchFeedPosts(tx, at, { tag }, 200));
    const posts = candidates.filter((post) => parseHashtags(richTextToPlainText(post.content)).includes(tag)).slice(0, 50);
    const body = renderRss({
      title: `#${tag} · ${SITE_NAME}`,
      link: `${web}/tags/${encodeURIComponent(tag)}`,
      description: translateServer(language, "taggedPosts", { tag }),
      selfUrl: `${server}/rss/tags/${encodeURIComponent(tag)}.xml`,
      items: rssItems(posts, web, server, language),
      language,
    });
    return sendText(reply, 200, "application/rss+xml; charset=utf-8", body, PUBLIC_DATA_CACHE);
  });

  /* 63. JSON Feed 1.1 per user */
  fastify.get("/feed/users/:file", async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    const username = (req.params.file ?? "").replace(/\.json$/, "");
    reply.header("cache-control", PUBLIC_DATA_CACHE);
    const feed = await readPublic(db, (tx) => fetchUserFeed(tx, username, now()));
    if (!feed) return sendJson(reply, 404, { error: translateServer(language, "errorProfileNotFound") });
    const { user, posts } = feed;
    const profileShare = `${server}/s/users/${encodeURIComponent(user.username)}`;
    return sendJson(
      reply,
      200,
      {
        version: "https://jsonfeed.org/version/1.1",
        title: `${user.name} (@${user.username}) · ${SITE_NAME}`,
        description: user.bio ? plainTextSnippet(user.bio, 300) : undefined,
        home_page_url: `${web}/users/${encodeURIComponent(user.id)}`,
        feed_url: `${server}/feed/users/${encodeURIComponent(user.username)}.json`,
        language,
        authors: [
          {
            name: user.name,
            url: profileShare,
            ...(user.image && /^https?:\/\//i.test(user.image) ? { avatar: user.image } : {}),
          },
        ],
        items: posts.map((post) => ({
          id: `${server}/s/posts/${encodeURIComponent(post.id)}`,
          url: `${web}/posts/${encodeURIComponent(post.id)}`,
          content_text: richTextToPlainText(post.content),
          date_published: post.createdAt.toISOString(),
          ...(post.updatedAt ? { date_modified: post.updatedAt.toISOString() } : {}),
          authors: [{ name: post.author.name, url: profileShare }],
          tags: parseHashtags(richTextToPlainText(post.content)),
        })),
      },
      PUBLIC_DATA_CACHE,
    );
  });

  /* 65. Explore / tag share pages. Raster cards contain only public UI
     copy and the normalized hashtag, never a fetched user image or feed. */
  const discoverImage = (kind: "explore" | "tags", language: SupportedLanguage, tag?: string) =>
    `${server}/og/${kind}${tag ? "/" + encodeURIComponent(tag) : ""}.png?lang=${language}&v=${OG_IMAGE_REVISION}`;

  const exploreCard = (language: SupportedLanguage) => ({
    heading: translateServer(language, "exploreLabel"),
    body: translateServer(language, "exploreBody"),
    tagline: translateServer(language, "tagline"),
  });

  fastify.get("/og/explore.png", async (req, reply) => {
    reply.header("vary", "Accept-Language")
      .header("content-type", OG_MIME).header("x-content-type-options", "nosniff")
      .header("cache-control", "public, max-age=3600");
    return reply.send(await renderOgPng(exploreCard(requestLanguage(req))));
  });

  fastify.get("/og/tags/:file", async (req, reply) => {
    const language = requestLanguage(req);
    const file = req.params.file ?? "";
    const tag = file.endsWith(".png") ? normalizeTag(file.slice(0, -4)) : "";
    if (!isValidTag(tag)) {
      return sendText(reply, 404, "text/plain; charset=utf-8", translateServer(language, "errorNotFound"), "no-store");
    }
    reply.header("content-type", OG_MIME).header("x-content-type-options", "nosniff").header("cache-control", "no-store");
    return reply.send(await renderOgPng({
      heading: `#${tag}`,
      body: translateServer(language, "taggedPosts", { tag }),
      tagline: translateServer(language, "tagline"),
    }));
  });

  const exploreShare = async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    reply.header("vary", "Accept-Language, User-Agent");
    return sendText(
      reply,
      200,
      "text/html; charset=utf-8",
      renderSharePage(
        {
          title: translateServer(language, "exploreTitle"),
          description: translateServer(language, "exploreDescription", {
            tagline: translateServer(language, "tagline"),
          }),
          url: `${server}/s/explore`,
          image: discoverImage("explore", language),
          imageType: OG_MIME,
          type: "website",
        },
        `${web}/explore`,
        translateServer(language, "exploreBody"),
        language,
      ),
      "no-store",
    );
  };
  fastify.get("/s/explore", exploreShare);
  fastify.get("/explore", exploreShare);
  fastify.get("/explore/", exploreShare);

  const tagShare = async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    const tag = normalizeTag(req.params.tag ?? "");
    reply.header("vary", "Accept-Language, User-Agent");
    if (!isValidTag(tag)) {
      return sendText(
        reply,
        404,
        "text/html; charset=utf-8",
        renderSharePage(
          {
            title: translateServer(language, "notFoundTitle"),
            description: translateServer(language, "tagNotFound"),
            url: `${server}/s/`,
            image: `${server}/og/default.png?v=${OG_IMAGE_REVISION}`,
            imageType: OG_MIME,
            type: "website",
            noindex: true,
          },
          `${web}/explore`,
          translateServer(language, "tagNotFound"),
          language,
        ),
        "no-store",
      );
    }
    return sendText(
      reply,
      200,
      "text/html; charset=utf-8",
      renderSharePage(
        {
          title: `#${tag} · ${SITE_NAME}`,
          description: translateServer(language, "taggedPosts", { tag }),
          url: `${server}/s/tags/${encodeURIComponent(tag)}`,
          image: discoverImage("tags", language, tag),
          imageType: OG_MIME,
          type: "website",
        },
        `${web}/tags/${encodeURIComponent(tag)}`,
        translateServer(language, "taggedPosts", { tag }),
        language,
      ),
      "no-store",
    );
  };
  fastify.get("/s/tags/:tag", tagShare);
  fastify.get("/tags/:tag", tagShare);
  fastify.get("/tags/:tag/", tagShare);

  /* 66. Health — no env values or secrets: liveness + per-service enums
     (database/redis/storage/jobs, Etap Beta 7). Optional services report
     not_configured; only a database outage answers 503. */
  // Share only overlapping work on this Fastify instance. After settlement,
  // the next request must probe again, including after a failure.
  let healthInFlight: ReturnType<typeof checkServices> | undefined;
  fastify.get("/health", async (_req: Request, reply: Reply) => {
    const services = await (healthInFlight ??= checkServices(db as never, process.env, fetchFn)
      .finally(() => { healthInFlight = undefined; }));
    const status = overallStatus(services);
    // DB down is the one hard failure: 503 + machine-readable code +
    // Retry-After, so monitors/load balancers can tell "database gone"
    // from a degraded optional service (200, status:"degraded").
    if (services.database !== "ok") reply.header("retry-after", "10");
    return sendJson(reply, services.database === "ok" ? 200 : 503, {
      status,
      ...(services.database === "ok" ? {} : { code: "DB_UNAVAILABLE" }),
      version,
      uptime: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      db: services.database,
      services,
      timestamp: now().toISOString(),
    });
  });
}
