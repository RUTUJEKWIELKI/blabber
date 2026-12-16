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

import { escapeHtml, renderSharePage, type FastifyLike, type Reply, type Request } from "./embed";
import { checkServices, overallStatus } from "./health-services";
import {
  requestLanguage,
  translateServer,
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
    const entries: SitemapEntry[] = [{ loc: web + "/" }, { loc: server + "/s/explore" }];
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

  /* 65. Explore / tag share pages */
  fastify.get("/s/explore", async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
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
          image: `${server}/og/default.svg?lang=${language}`,
          imageType: "image/svg+xml",
          type: "website",
        },
        `${web}/explore`,
        translateServer(language, "exploreBody"),
        language,
      ),
      "public, max-age=60, s-maxage=300",
    );
  });

  fastify.get("/s/tags/:tag", async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    const tag = normalizeTag(req.params.tag ?? "");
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
            image: `${server}/og/default.svg?lang=${language}`,
            imageType: "image/svg+xml",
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
          image: `${server}/og/default.svg?lang=${language}`,
          imageType: "image/svg+xml",
          type: "website",
        },
        `${web}/tags/${encodeURIComponent(tag)}`,
        translateServer(language, "taggedPosts", { tag }),
        language,
      ),
      "public, max-age=60, s-maxage=300",
    );
  });

  /* 66. Health — no env values or secrets: liveness + per-service enums
     (database/redis/storage/jobs, Etap Beta 7). Optional services report
     not_configured; only a database outage answers 503. */
  fastify.get("/health", async (_req: Request, reply: Reply) => {
    const services = await checkServices(db as never, process.env, fetchFn);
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
