/**
 * Public share / embed surfaces for incommon.
 *
 * These routes are intentionally unauthenticated so link crawlers
 * (Discord, Facebook, X, Telegram, ...) and third-party pages can render
 * previews. They expose only explicitly public top-level posts and public profiles:
 * post content, author name/username/avatar, public like/reply/repost counts, and
 * profile bio/website/location/counts. Never email, date of birth,
 * gender or phone number. See docs/embeds.md.
 */

export type EmbedTheme = "light" | "dark" | "auto";

export type PublicAuthor = { id: string; name: string; username: string | null; image: string | null };

export type PublicQuotedPost = {
  id: string;
  content: string;
  author: PublicAuthor;
};

export type PublicPoll = {
  endsAt: Date | null;
  options: { id: string; label: string; votes: number }[];
};

export type PublicPost = {
  id: string;
  content: string;
  parentId: string | null;
  createdAt: Date;
  editedAt: Date | null;
  author: PublicAuthor;
  imageUrl?: string | null;
  likeCount: number | null;
  replyCount: number | null;
  repostCount: number | null;
  /** Present only when the quoted post itself is public. */
  quotedPost?: PublicQuotedPost | null;
  poll?: PublicPoll | null;
};

export type PublicProfile = {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  bio: string | null;
  website: string | null;
  city: string | null;
  country: string | null;
  joinedAt: Date;
  postCount: number;
  /** Both network counts are null when the owner hides followers. */
  followerCount: number | null;
  followingCount: number | null;
};

export type EmbedOptions = {
  db: PublicReader;
  /** Public origin of the web app, e.g. https://incommon.example */
  webOrigin: string;
  /** Public origin of this server, e.g. https://api.incommon.example */
  serverOrigin: string;
  /** Optional bounded raster port for disposable tests. Production uses the configured public S3 bucket. */
  loadRaster?: typeof loadPublicEmbedRaster;
  /** Optional shared per-IP budget for all dynamic anonymous preview reads. */
  allow?: (ip: string) => Promise<boolean>;
};

import { createHash } from "node:crypto";
import { loadPublicEmbedRaster } from "@blabber/api/lib/public-embed-raster";
import { plainTextSnippet, richTextToPlainText } from "@blabber/api/lib/text";
import {
  formatServerDate,
  formatServerNumber,
  requestLanguage,
  translateServer,
  type SupportedLanguage,
} from "./i18n";
import { replyAlreadySent } from "./maintenance";
import { defaultOgPng, OG_HEIGHT, OG_IMAGE_REVISION, OG_MIME, OG_WIDTH, renderOgPng } from "./og-png";
import {
  publicAccounts,
  publicPostCount,
  publicPostEngagement,
  publicPostIds,
  publicationSelect,
  readPublic,
  type PublicReader,
  type PublicSnapshot,
} from "./public-access";

const SITE_NAME = "incommon";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function truncate(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function normalizeTheme(value: unknown): EmbedTheme {
  return value === "dark" || value === "light" ? value : "auto";
}

function trimOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  const letters = parts.map((p) => p.match(/[\p{L}\p{N}]/u)?.[0] ?? "").join("").toUpperCase();
  return letters || "i";
}

function handle(username: string | null): string {
  return username ? `@${username}` : "";
}

function identityLabel(person: { name: string; username: string | null }) {
  return person.username ? `${person.name} (${handle(person.username)})` : person.name;
}

function postTitle(post: PublicPost, language: SupportedLanguage) {
  return translateServer(language, "postBy", { name: identityLabel(post.author) });
}

function profileCounts(profile: PublicProfile, language: SupportedLanguage) {
  return [
    translateServer(language, "posts", { count: profile.postCount }),
    ...(profile.followerCount === null ? [] : [translateServer(language, "followers", { count: profile.followerCount })]),
    ...(profile.followingCount === null ? [] : [translateServer(language, "following", { count: profile.followingCount })]),
  ];
}
function postCounts(post: { likeCount?: number | null; replyCount?: number | null; repostCount?: number | null }, language: SupportedLanguage) {
  return [
    ...(typeof post.likeCount === "number" ? [translateServer(language, "likes", { count: post.likeCount })] : []),
    ...(typeof post.replyCount === "number" ? [translateServer(language, "replies", { count: post.replyCount })] : []),
    ...(typeof post.repostCount === "number" ? [translateServer(language, "reposts", { count: post.repostCount })] : []),
  ];
}

function postMetrics(post: PublicPost, language: SupportedLanguage) {
  return {
    ...(post.likeCount === null ? {} : { likes: formatServerNumber(language, post.likeCount) }),
    ...(post.replyCount === null ? {} : { replies: formatServerNumber(language, post.replyCount) }),
    ...(post.repostCount === null ? {} : { reposts: formatServerNumber(language, post.repostCount) }),
  };
}

function isHttpUrl(value: string | null | undefined): value is string {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value) || /[\p{Cc}\p{Bidi_Control}]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && (url.protocol === "https:" || url.protocol === "http:");
  } catch { return false; }
}

/** Tokenize once; escape every raw value and never linkify the generated HTML. */
export function richTextHtml(content: string, webOrigin: string): string {
  const web = trimOrigin(webOrigin);
  const pattern = /https?:\/\/[^\s<>"']+|(?<![\p{L}\p{N}_])#[\p{L}\p{N}_]+|(?<![\p{L}\p{N}_@])@[a-zA-Z0-9_]{3,20}(?![a-zA-Z0-9_])/gu;
  let result = "";
  let offset = 0;
  for (const match of content.matchAll(pattern)) {
    const value = match[0];
    result += escapeHtml(content.slice(offset, match.index));
    offset = match.index + value.length;
    let label = value;
    let url = "";
    let tail = "";
    if (value.startsWith("#")) {
      url = `${web}/search?q=${encodeURIComponent(value)}`;
    } else if (value.startsWith("@")) {
      url = `${web}/users/by-username/${value.slice(1)}`;
    } else {
      label = value.replace(/[.,;:!?)]+$/, "");
      tail = value.slice(label.length);
      if (isHttpUrl(label)) url = label;
    }
    result += url
      ? `<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer noopener">${escapeHtml(label)}</a>${escapeHtml(tail)}`
      : escapeHtml(value);
  }
  return result + escapeHtml(content.slice(offset));
}

type Meta = { title: string; description: string; url: string; image: string; imageType?: string; imageAlt?: string; type: string; author?: string; publishedTime?: string; modifiedTime?: string; profileUsername?: string; oembedUrl?: string; noindex?: boolean };

const ogLocales: Record<SupportedLanguage, string> = { en: "en_US", pl: "pl_PL", de: "de_DE", es: "es_ES", fr: "fr_FR", uk: "uk_UA" };

function metaTags(meta: Meta, language: SupportedLanguage): string {
  const e = escapeHtml;
  const imageAlt = truncate(meta.imageAlt ?? meta.description, 120);
  const lines = [
    `<title>${e(meta.title)}</title>`,
    `<meta name="description" content="${e(meta.description)}" />`,
    meta.noindex ? `<meta name="robots" content="noindex" />` : "",
    `<meta name="theme-color" content="#0C263B" />`,
    `<link rel="canonical" href="${e(meta.url)}" />`,
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:locale" content="${ogLocales[language]}" />`,
    `<meta property="og:type" content="${e(meta.type)}" />`,
    `<meta property="og:title" content="${e(meta.title)}" />`,
    `<meta property="og:description" content="${e(meta.description)}" />`,
    `<meta property="og:url" content="${e(meta.url)}" />`,
    `<meta property="og:image" content="${e(meta.image)}" />`,
    `<meta property="og:image:width" content="${OG_WIDTH}" />`,
    `<meta property="og:image:height" content="${OG_HEIGHT}" />`,
    meta.image.startsWith("https://") ? `<meta property="og:image:secure_url" content="${e(meta.image)}" />` : "",
    meta.imageType ? `<meta property="og:image:type" content="${e(meta.imageType)}" />` : "",
    `<meta property="og:image:alt" content="${e(imageAlt)}" />`,
    meta.author ? `<meta property="article:author" content="${e(meta.author)}" />` : "",
    meta.publishedTime ? `<meta property="article:published_time" content="${e(meta.publishedTime)}" />` : "",
    meta.modifiedTime ? `<meta property="article:modified_time" content="${e(meta.modifiedTime)}" />` : "",
    meta.profileUsername ? `<meta property="profile:username" content="${e(meta.profileUsername)}" />` : "",
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${e(meta.title)}" />`,
    `<meta name="twitter:description" content="${e(meta.description)}" />`,
    `<meta name="twitter:image" content="${e(meta.image)}" />`,
    `<meta name="twitter:image:alt" content="${e(imageAlt)}" />`,
    meta.oembedUrl
      ? `<link rel="alternate" type="application/json+oembed" href="${e(meta.oembedUrl)}" title="${e(meta.title)}" />`
      : "",
  ];
  return lines.filter(Boolean).join("\n    ");
}

const PAGE_CSS = `
  body.share-page{min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:clamp(12px,4vw,36px);background:var(--bg)}
  .share-page main{width:min(100%,36rem);min-width:0}
  .share-page .share-shell{padding:clamp(16px,5vw,32px)}
  .share-page .wordmark{font-size:1.35rem}
  .share-page article,.share-message{margin-top:20px;min-width:0}
  .share-page h1{font-size:clamp(1.25rem,4vw,1.8rem);line-height:1.2}
  .share-page .content{font-size:1.125rem}
  .share-page nav{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}
  .share-page nav .button{flex:1 1 11rem}
  .share-page nav .secondary{color:var(--accent);background:var(--card);border:1px solid var(--line)}
`;

type DiscussionPreview = { signupUrl: string; createdAt: Date; replyCount: number | null; author?: PublicAuthor; avatar?: Buffer; likeCount?: number | null; repostCount?: number | null };
type SharePreview = DiscussionPreview | { profile: PublicProfile };

function brandHtml() {
  return `<span class="wordmark" aria-label="incommon">incommon<i>.</i></span>`;
}

function statsHtml(labels: string[]) {
  return `<ul class="stats">${labels.map(label => `<li>${escapeHtml(label)}</li>`).join("")}</ul>`;
}

// The public profile share uses a local monogram, never an externally
// hosted avatar. Public links do not need to request any third-party origin.
function monogramHtml(name: string) {
  return `<span class="avatar" aria-hidden="true">${escapeHtml(initials(name))}</span>`;
}
function identityHeading(person: {name: string; username: string | null}, heading = "h1", avatar?: Buffer) {
  return `<div class="identity">${avatarHtml(person.name, avatar)}<div class="identity-text"><${heading} dir="auto">${escapeHtml(person.name)}</${heading}>${person.username ? `<p class="handle" dir="ltr">${escapeHtml(handle(person.username))}</p>` : ""}</div></div>`;
}

export function renderSharePage(
  meta: Meta,
  redirectTo: string,
  bodyText: string,
  language: SupportedLanguage = "en",
  preview?: SharePreview,
): string {
  const e = escapeHtml;
  const discussion = preview && "signupUrl" in preview ? preview : undefined;
  const profile = preview && "profile" in preview ? preview.profile : undefined;
  const kind = discussion ? "post" : profile ? "profile" : "discover";
  const identity = discussion?.author;
  // No session data or reply bodies: a shared link can be opened outside
  // the app. Signed-in access is checked again on the discussion route.
  const body = discussion ? `
      <article>
        ${identity ? identityHeading(identity, "h1", discussion.avatar) : `<h1 dir="auto">${e(meta.title)}</h1>`}
        ${bodyText ? `<p dir="auto" class="content">${e(bodyText)}</p>` : ""}
        <div class="details"><time datetime="${discussion.createdAt.toISOString()}">${e(formatServerDate(language, discussion.createdAt))}</time>
        ${statsHtml(postCounts(discussion, language))}</div>
      </article>
      <nav>
        <a class="button" href="${e(redirectTo)}">${e(translateServer(language, "openPost"))}</a>
        <a class="button secondary" href="${e(discussion.signupUrl)}">${e(translateServer(language, "joinDiscussion"))}</a>
      </nav>` : profile ? `
      <article>
        ${identityHeading(profile)}
        ${bodyText ? `<p dir="auto" class="content">${e(bodyText)}</p>` : ""}
        <div class="details">${statsHtml(profileCounts(profile, language))}</div>
      </article>
      <nav><a class="button" href="${e(redirectTo)}">${e(translateServer(language, "openIn"))}</a></nav>` : `
      <div class="share-message"><h1 dir="auto">${e(meta.title)}</h1><p class="content" dir="auto">${e(bodyText)}</p></div>
      <nav><a class="button" href="${e(redirectTo)}">${e(translateServer(language, "openIn"))}</a></nav>`;
  // Preserve ordinary home/discover redirect behavior. A public post,
  // profile or missing-item preview deliberately waits for a reader action.
  const redirect = preview || meta.noindex ? "" : `<script>location.replace(${JSON.stringify(redirectTo).replaceAll("<", "\\u003c")});</script>`;
  return `<!doctype html>
<html lang="${language}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    ${metaTags(meta, language)}
    <style>${embedCss("auto", kind)}${PAGE_CSS}</style>
  </head>
  <body class="share-page">
    <main>
      <div class="card share-shell">
        ${embedMasthead()}${body}
      </div>
    </main>
    ${redirect}
  </body>
</html>
`;
}

export function renderNotFoundPage(kind: "post" | "profile", serverOrigin: string, language: SupportedLanguage = "en"): string {
  const server = trimOrigin(serverOrigin);
  return renderSharePage(
    {
      title: translateServer(language, "notFoundTitle"),
      description: translateServer(language, kind === "post" ? "postNotFound" : "profileNotFound"),
      url: `${server}/s/`,
      image: `${server}/og/default.png?v=${OG_IMAGE_REVISION}`,
      imageType: OG_MIME,
      type: "website",
      noindex: true,
    },
    `${server}/s/`,
    translateServer(language, kind === "post" ? "postNotFound" : "profileNotFound"),
    language,
  );
}

function ogImageUrl(server: string, kind: "posts" | "users" | "profiles", value: string, language: SupportedLanguage) {
  return `${server}/og/${kind}/${encodeURIComponent(value)}.png?lang=${language}&v=${OG_IMAGE_REVISION}`;
}

function oembedThumbnail(url: string) {
  return { thumbnail_url: url, thumbnail_width: OG_WIDTH, thumbnail_height: OG_HEIGHT };
}

/* ---------- iframe embed widgets ---------- */

type EmbedKind = "post" | "profile" | "discover";
function embedCss(theme: EmbedTheme, kind: EmbedKind = "discover"): string {
  const profile = kind === "profile";
  const dark = `
    --bg:#0D1924;--card:#152635;--ink:#F2F7FC;--muted:#B7C7D8;--line:#3E5163;--accent:${profile ? "#86E0CB" : "#8AD6FF"};--accent-ink:#102535;--tint:${profile ? "#21413E" : "#1D3C53"};`;
  const light = `
    --bg:#EAF3FA;--card:#FEFFFF;--ink:#152B40;--muted:#4E6275;--line:#D0DDE7;--accent:${profile ? "#12695F" : "#075B98"};--accent-ink:#FFFFFF;--tint:${profile ? "#E3F3EF" : "#E8F4FC"};`;
  const themed = theme === "dark" ? dark : light;
  const automatic = theme === "auto" ? `@media (prefers-color-scheme:dark){:root{${dark}}}` : "";
  return `
  :root{${themed}color-scheme:${theme === "auto" ? "light dark" : theme}}
  ${automatic}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:15px;line-height:1.5}
  .card{min-width:0;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:clamp(12px,4vw,24px);margin:0;overflow-wrap:anywhere;box-shadow:0 6px 24px #172e4310}
  .masthead{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--line);padding-bottom:12px;margin-bottom:16px}
  .wordmark{font-family:system-ui,sans-serif;font-weight:750;color:var(--ink);letter-spacing:-.04em;font-size:1.1rem;white-space:nowrap}
  .wordmark i{color:var(--accent);font-style:normal}
  .masthead-mark{width:24px;height:7px;border-radius:4px;background:var(--accent);opacity:.85}
  a{color:var(--accent);text-decoration:none;overflow-wrap:anywhere}
  a:hover{text-decoration:underline;text-underline-offset:3px}
  a:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:4px}
  .identity{display:flex;gap:12px;align-items:center;min-width:0}
  a.identity{color:var(--ink);text-decoration:none;min-height:52px}
  a.identity:hover .name{text-decoration:underline;text-underline-offset:3px}
  .identity-text{flex:1;min-width:0}
  .avatar{width:52px;height:52px;border-radius:16px;background:var(--tint);color:var(--accent);display:grid;place-items:center;font-size:1.2rem;font-weight:750;flex:none;overflow:hidden}
  .avatar img{width:100%;height:100%;object-fit:cover}
  h1,.name{font-size:1.2rem;font-weight:700;color:var(--ink);margin:0;line-height:1.3}
  .handle,.meta,.details{color:var(--muted);font-size:.875rem;line-height:1.5;margin:0}
  .handle{margin-top:4px}
  .details{margin-top:14px;display:grid;gap:8px}
  .content{margin:16px 0 0;font-size:1.075rem;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}
  .bio{margin:14px 0 0;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere}
  .profile-meta{display:grid;gap:6px;margin-top:12px}
  .foot{margin-top:18px;padding-top:14px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;gap:14px;align-items:center;justify-content:space-between}
  .stats{padding:0;margin:0;display:flex;gap:6px 14px;flex-wrap:wrap;list-style:none;color:var(--muted);font-size:.84rem;font-variant-numeric:tabular-nums}
  .stats li{max-width:100%;min-width:0}
  .button{min-height:44px;min-width:0;display:inline-flex;align-items:center;justify-content:center;text-align:center;padding:10px 16px;border:1px solid transparent;border-radius:9px;background:var(--accent);color:var(--accent-ink);font-size:.91rem;font-weight:650;line-height:1.3;text-decoration:none}
  .button:hover{text-decoration:underline;text-underline-offset:3px}
  .quote{margin:16px 0 0;border:1px solid var(--line);border-inline-start:3px solid var(--accent);border-radius:10px;padding:12px 14px;background:var(--bg);min-width:0}
  .quote .qhead{font-size:.875rem}
  .quote .qhead .name{font-size:.95rem}
  .quote .qcontent{margin:6px 0 0;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
  .poll{margin:16px 0 0;display:grid;gap:8px}
  .poll-option{position:relative;border:1px solid var(--line);border-radius:8px;padding:10px 12px;overflow:hidden}
  .poll-bar{position:absolute;inset:0 auto 0 0;background:var(--tint)}
  .poll-row{position:relative;display:flex;align-items:baseline;justify-content:space-between;gap:12px}
  .poll-row>span:first-child{min-width:0;overflow-wrap:anywhere}
  .poll-pct{color:var(--ink);font-variant-numeric:tabular-nums;white-space:nowrap;font-size:.85rem}
  .poll-meta{color:var(--muted);font-size:.875rem}
  @media(max-width:320px){.foot{align-items:stretch}.foot .button{width:100%}.poll-row{flex-wrap:wrap}.avatar{width:44px;height:44px}}
  `;
}

const RESIZE_SOURCE = `(function(){var last=-1;function send(){try{var root=document.querySelector(".card");var height=Math.ceil(root?root.getBoundingClientRect().height:document.body.scrollHeight);if(height===last)return;last=height;parent.postMessage({type:"incommon:embed-resize",height:height},"*")}catch(e){}}
addEventListener("load",send);addEventListener("resize",send);if(typeof ResizeObserver==="function"){new ResizeObserver(send).observe(document.body)}setTimeout(send,50);setTimeout(send,400);})();`;
const RESIZE_SCRIPT = `<script>${RESIZE_SOURCE}</script>`;
const RESIZE_SCRIPT_HASH = createHash("sha256").update(RESIZE_SOURCE).digest("base64");

/** Inline only verified raster bytes produced by our first-party loader;
 * never pass a stored external avatar URL into a visitor's browser. */
function avatarHtml(name: string, image?: Buffer) {
  if (image && image.length <= 512 * 1024 && image.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    return `<span class="avatar"><img src="data:image/png;base64,${image.toString("base64")}" alt="" width="52" height="52" /></span>`;
  }
  return monogramHtml(name);
}

function embedMasthead() {
  return `<header class="masthead">${brandHtml()}<span class="masthead-mark" aria-hidden="true"></span></header>`;
}

function embedShell(title: string, theme: EmbedTheme, inner: string, language: SupportedLanguage = "en", kind: EmbedKind = "discover"): string {
  return `<!doctype html>
<html lang="${language}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <meta name="referrer" content="no-referrer" />
    <title>${escapeHtml(title)}</title>
    <style>${embedCss(theme, kind)}</style>
  </head>
  <body>
    ${inner}
    ${RESIZE_SCRIPT}
  </body>
</html>
`;
}

function quotedHtml(quoted: PublicQuotedPost, web: string): string {
  const quotedUrl = `${web}/posts/${encodeURIComponent(quoted.id)}`;
  return `<blockquote class="quote">
        <div class="qhead"><a class="name" href="${escapeHtml(quotedUrl)}" target="_blank" rel="noopener">${escapeHtml(quoted.author.name)}</a>${quoted.author.username ? ` <span class="handle">${escapeHtml(handle(quoted.author.username))}</span>` : ""}</div>
        <p class="qcontent" dir="auto">${richTextHtml(richTextToPlainText(quoted.content), web)}</p>
      </blockquote>`;
}

function pollHtml(poll: PublicPoll, language: SupportedLanguage): string {
  const total = poll.options.reduce((sum, option) => sum + option.votes, 0);
  const options = poll.options
    .map((option) => {
      const pct = total > 0 ? Math.round((option.votes / total) * 100) : 0;
      return `<div class="poll-option"><span class="poll-bar" style="width:${pct}%"></span><span class="poll-row"><span dir="auto">${escapeHtml(richTextToPlainText(option.label))}</span><span class="poll-pct">${formatServerNumber(language, pct)}% · ${formatServerNumber(language, option.votes)}</span></span></div>`;
    })
    .join("\n        ");
  const ends = poll.endsAt
    ? translateServer(
        language,
        poll.endsAt.getTime() > Date.now() ? "pollEnds" : "pollEnded",
        { date: formatServerDate(language, poll.endsAt) },
      )
    : translateServer(language, "poll");
  return `<div class="poll" role="group" aria-label="${escapeHtml(translateServer(language, "pollResults"))}">
        ${options}
        <span class="poll-meta">${escapeHtml(translateServer(language, "votes", { count: total }))} · ${escapeHtml(ends)}</span>
      </div>`;
}

export function renderPostEmbed(post: PublicPost, opts: { webOrigin: string; theme: EmbedTheme; language?: SupportedLanguage; avatar?: Buffer }): string {
  const language = opts.language ?? "en";
  const web = trimOrigin(opts.webOrigin);
  const postUrl = `${web}/posts/${encodeURIComponent(post.id)}`;
  const profileUrl = `${web}/profile/${encodeURIComponent(post.author.id)}`;
  const date = formatServerDate(language, post.createdAt);
  const inner = `<article class="card">
      ${embedMasthead()}
      <a class="identity" href="${escapeHtml(profileUrl)}" target="_blank" rel="noreferrer noopener">
        ${avatarHtml(post.author.name, opts.avatar)}
        <div class="identity-text"><h1 dir="auto">${escapeHtml(post.author.name)}</h1>${post.author.username ? `<p class="handle" dir="ltr">${escapeHtml(handle(post.author.username))}</p>` : ""}</div>
      </a>
      <p class="meta"><time datetime="${post.createdAt.toISOString()}">${escapeHtml(date)}</time>${post.editedAt ? ` · ${escapeHtml(translateServer(language, "edited"))}` : ""}</p>
      ${post.content ? `<p class="content" dir="auto">${richTextHtml(richTextToPlainText(post.content), web)}</p>` : ""}
      ${post.quotedPost ? quotedHtml(post.quotedPost, web) : ""}
      ${post.poll && post.poll.options.length > 0 ? pollHtml(post.poll, language) : ""}
      <footer class="foot">
        ${statsHtml(postCounts(post, language))}
        <a class="button" href="${escapeHtml(postUrl)}" target="_blank" rel="noreferrer noopener">${escapeHtml(translateServer(language, "openPost"))}</a>
      </footer>
    </article>`;
  return embedShell(postTitle(post, language), opts.theme, inner, language, "post");
}

export function renderUserEmbed(profile: PublicProfile, opts: { webOrigin: string; theme: EmbedTheme; language?: SupportedLanguage; avatar?: Buffer }): string {
  const language = opts.language ?? "en";
  const web = trimOrigin(opts.webOrigin);
  const profileUrl = `${web}/profile/${encodeURIComponent(profile.id)}`;
  const location = [profile.city, profile.country].filter(Boolean).join(", ");
  const info = `${location ? `<p class="meta" dir="auto">${escapeHtml(location)}</p>` : ""}
      ${isHttpUrl(profile.website) ? `<p class="meta"><a href="${escapeHtml(profile.website)}" target="_blank" rel="noreferrer noopener">${escapeHtml(profile.website)}</a></p>` : ""}`;
  const inner = `<section class="card" aria-label="${escapeHtml(translateServer(language, "profileOf", { name: profile.name }))}">
      ${embedMasthead()}
      <div class="identity">
        ${avatarHtml(profile.name, opts.avatar)}
        <div class="identity-text"><h1 dir="auto">${escapeHtml(profile.name)}</h1>${profile.username ? `<p class="handle" dir="ltr">${escapeHtml(handle(profile.username))}</p>` : ""}</div>
      </div>
      ${profile.bio ? `<p class="bio" dir="auto">${richTextHtml(richTextToPlainText(profile.bio), web)}</p>` : ""}
      ${location || isHttpUrl(profile.website) ? `<div class="profile-meta">${info}</div>` : ""}
      <footer class="foot">
        ${statsHtml(profileCounts(profile, language))}
        <a class="button" href="${escapeHtml(profileUrl)}" target="_blank" rel="noreferrer noopener">${escapeHtml(translateServer(language, "openIn"))}</a>
      </footer>
    </section>`;
  return embedShell(translateServer(language, "profileOf", {name: profile.name}), opts.theme, inner, language, "profile");
}

export function renderEmbedNotFound(kind: "post" | "profile", theme: EmbedTheme, language: SupportedLanguage = "en"): string {
  const inner = `<section class="card">${embedMasthead()}<h1>${escapeHtml(translateServer(language, "errorNotFound"))}</h1>
      <p class="content">${escapeHtml(translateServer(language, kind === "post" ? "postNotFound" : "profileNotFound"))}</p></section>`;
  return embedShell(translateServer(language, "notFoundTitle"), theme, inner, language);
}

/* ---------- oEmbed ---------- */

type ProfileKey = { id: string } | { username: string };
export type OembedTarget = { kind: "post"; id: string } | ({ kind: "user" } & ProfileKey);

export function parseOembedTarget(rawUrl: string, origins: readonly string[]): OembedTarget | null {
  if (typeof rawUrl !== "string" || rawUrl.length > 4096 || /[\p{Cc}\p{Bidi_Control}]/u.test(rawUrl)) return null;
  try {
    const allowed = new Set(origins.map(origin => new URL(origin).origin));
    // The production apex and www are configured aliases of this application.
    // Never generalize the exception to sibling subdomains or lookalike hosts.
    if (allowed.has("https://www.incommon.rocks") || allowed.has("https://incommon.rocks")) {
      allowed.add("https://www.incommon.rocks");
      allowed.add("https://incommon.rocks");
    }
    const rootRelative = rawUrl.startsWith("/") && !rawUrl.startsWith("//");
    const url = rootRelative ? new URL(rawUrl, origins[0]) : new URL(rawUrl);
    if (!isHttpUrl(url.href) || !allowed.has(url.origin)) return null;
    const pathname = url.pathname;
    const post = pathname.match(/^\/(?:s\/)?posts\/([^/]+)\/?$/);
    const validId = (value: string) => /^[A-Za-z0-9_-]{1,128}$/.test(value);
    if (post?.[1]) {
      const id = decodeURIComponent(post[1]);
      return validId(id) ? { kind: "post", id } : null;
    }
    const profile = pathname.match(/^\/(?:s\/profiles|profile)\/([A-Za-z0-9_-]{1,128})\/?$/);
    if (profile?.[1]) return { kind: "user", id: profile[1] };
    const user = pathname.match(/^\/(?:s\/users|users\/by-username)\/([^/]+)\/?$/);
    if (user?.[1]) {
      const username = decodeURIComponent(user[1]).replace(/^@/, "");
      return validId(username) ? { kind: "user", username } : null;
    }
    return null;
  } catch {
    return null;
  }
}

function boundEmbedDimension(value: string | undefined, maximum: number) {
  const size = Number(value);
  return Number.isFinite(size) && size >= 1 ? Math.min(maximum, Math.floor(size)) : maximum;
}

function estimatedLines(value: string | null | undefined, width: number) {
  if (!value) return 0;
  // Conservative estimate for the initial iframe; the scrollable widget and
  // validated ResizeObserver message still handle exact layout and wrapping.
  const columns = Math.max(8, Math.floor((width - 56) / 9));
  return richTextToPlainText(value).split("\n").reduce((lines, text) => lines + Math.max(1, Math.ceil(Array.from(text).length / columns)), 0);
}

function postEmbedHeight(post: PublicPost, width: number) {
  return 245 + estimatedLines(post.content, width) * 27 +
    (post.quotedPost ? 66 + estimatedLines(post.quotedPost.content, width - 32) * 24 : 0) +
    (post.poll ? 36 + post.poll.options.reduce((total, option) => total + Math.max(48, estimatedLines(option.label, width - 116) * 22 + 24), 0) : 0);
}

function profileEmbedHeight(profile: PublicProfile, width: number) {
  return 225 + estimatedLines(profile.bio, width) * 25 +
    estimatedLines([profile.city, profile.country].filter(Boolean).join(", "), width) * 23 +
    (isHttpUrl(profile.website) ? estimatedLines(profile.website, width) * 23 : 0);
}

export function oembedHtml(embedUrl: string, title: string, width: number, height: number): string {
  return `<iframe src="${escapeHtml(embedUrl)}" title="${escapeHtml(title)}" width="${width}" height="${height}" style="border:0;max-width:100%" loading="lazy" referrerpolicy="no-referrer" allowfullscreen></iframe>`;
}

/* ---------- embed.js ---------- */

export function embedJsSource(language: SupportedLanguage = "en"): string {
  return `/* incommon embed loader — https://incommon.example/docs/embeds (see docs/embeds.md) */
(function () {
  "use strict";
  var script = document.currentScript;
  var origin = script && script.src ? new URL(script.src).origin : location.origin;
  var frames = [];

  function makeFrame(src, title, height) {
    var iframe = document.createElement("iframe");
    iframe.src = src;
    iframe.title = title;
    iframe.loading = "lazy";
    iframe.setAttribute("allowfullscreen", "");
    iframe.style.cssText = "border:0;width:100%;max-width:560px;display:block";
    iframe.height = String(height);
    frames.push(iframe);
    return iframe;
  }

  function upgrade(el) {
    if (el.getAttribute("data-incommon-done")) return;
    var postId = el.getAttribute("data-post-id") || el.getAttribute("data-incommon-post");
    var username = el.getAttribute("data-username") || el.getAttribute("data-incommon-user");
    var theme = el.getAttribute("data-theme") || "auto";
    var lang = el.getAttribute("data-lang") || ${JSON.stringify(language)};
    var src = null, title = ${JSON.stringify(translateServer(language, "embedTitle"))}, height = 340;
    if (postId) {
      src = origin + "/embed/posts/" + encodeURIComponent(postId) + "?theme=" + encodeURIComponent(theme) + "&lang=" + encodeURIComponent(lang);
      title = ${JSON.stringify(translateServer(language, "postOnIncommon"))};
    } else if (username) {
      src = origin + "/embed/users/" + encodeURIComponent(username.replace(/^@/, "")) + "?theme=" + encodeURIComponent(theme) + "&lang=" + encodeURIComponent(lang);
      title = ${JSON.stringify(translateServer(language, "profileOnIncommon"))};
      height = 320;
    }
    if (!src) return;
    el.setAttribute("data-incommon-done", "1");
    el.replaceWith(makeFrame(src, title, height));
  }

  function scan() {
    document
      .querySelectorAll("blockquote.incommon-embed, [data-incommon-post], [data-incommon-user]")
      .forEach(upgrade);
  }

  addEventListener("message", function (event) {
    if (event.origin !== origin) return;
    var data = event.data;
    if (!data || data.type !== "incommon:embed-resize" || typeof data.height !== "number" || !Number.isFinite(data.height)) return;
    frames.forEach(function (iframe) {
      if (iframe.contentWindow === event.source) {
        iframe.height = String(Math.max(80, Math.min(1200, Math.ceil(data.height))));
      }
    });
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scan);
  } else {
    scan();
  }
  window.incommonEmbed = { scan: scan };
})();
`;
}

/* ---------- data access (public fields only) ---------- */

function toDateOrNull(value: unknown): Date | null {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

async function fetchPost(db: PublicSnapshot, id: string): Promise<PublicPost | null> {
  const post = await db.post.findUnique({
    where: { id },
    select: {
      ...publicationSelect, createdAt: true, editedAt: true,
      quotedPost: { select: publicationSelect },
      pollEndsAt: true,
      pollOptions: {
        orderBy: { position: "asc" },
        select: { id: true, label: true, position: true },
      },
    },
  });
  if (!post) return null;
  const quoted = post.quotedPost;
  const allowed = await publicPostIds(db, quoted ? [post, quoted] : [post]);
  if (!allowed.has(post.id)) return null;

  const { id: authorId, name, username, image } = post.author;
  const author = { id: authorId, name, username, image };
  const quotedPost: PublicQuotedPost | null =
    quoted && allowed.has(quoted.id)
      ? {
          id: quoted.id,
          content: quoted.content,
          author: {
            id: quoted.author.id, name: quoted.author.name,
            username: quoted.author.username, image: quoted.author.image,
          },
        }
      : null;

  const engagement = await publicPostEngagement(db, post.id, post.pollOptions.map(option => option.id));
  const options = engagement.pollVotes ? post.pollOptions.map((option) => ({
    id: option.id,
    label: option.label,
    votes: engagement.pollVotes!.get(option.id) ?? 0,
  })) : [];
  const poll: PublicPoll | null =
    options.length > 0 ? { endsAt: toDateOrNull(post.pollEndsAt), options } : null;

  return {
    id: post.id,
    content: post.content,
    parentId: post.parentId,
    createdAt: post.createdAt,
    editedAt: post.editedAt,
    author,
    imageUrl: post.imageUrl,
    likeCount: engagement.likeCount,
    replyCount: engagement.replyCount,
    repostCount: engagement.repostCount,
    quotedPost,
    poll,
  };
}

async function fetchProfile(db: PublicSnapshot, key: ProfileKey): Promise<PublicProfile | null> {
  const user = await db.user.findFirst({
    where: "id" in key ? { id: key.id } : { username: key.username.replace(/^@/, "").toLowerCase() },
    select: {
      id: true, name: true, username: true, image: true, bio: true, website: true,
      city: true, country: true, createdAt: true, isPrivate: true, suspendedUntil: true,
      _count: { select: { followers: true, following: true } },
    },
  });
  if (!user) return null;
  const visibility = (await publicAccounts(db, [user], new Date(), true)).get(user.id);
  if (!visibility) return null;
  const { id, name, username: handle, image, bio, website, city, country } = user;
  const profile = { id, name, username: handle, image, bio, website, city, country };
  // Omitted keys default to everyone. Unknown or invalid values never do.
  if (visibility.website !== undefined && visibility.website !== "everyone") profile.website = null;
  if (visibility.location !== undefined && visibility.location !== "everyone") {
    profile.city = null;
    profile.country = null;
  }
  const hideFollowers = visibility.followers !== undefined && visibility.followers !== "everyone";
  return {
    ...profile,
    joinedAt: user.createdAt,
    postCount: await publicPostCount(db, "profile", user.id),
    followerCount: hideFollowers ? null : user._count.followers,
    followingCount: hideFollowers ? null : user._count.following,
  };
}

/* ---------- Fastify registration ---------- */

export type Reply = {
  status: (code: number) => Reply;
  header: (name: string, value: string) => Reply;
  send: (body: string | Buffer) => unknown;
  /** Fastify sets this once send() ran; a second send throws. */
  sent?: boolean;
  raw?: { headersSent?: boolean; writableEnded?: boolean };
};
export type Request = {
  ip?: string;
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  headers?: Record<string, string | string[] | undefined>;
};
export type FastifyLike = { get: (path: string, handler: (req: Request, reply: Reply) => Promise<unknown>) => void };

function html(reply: Reply, body: string, status = 200) {
  if (replyAlreadySent(reply)) return reply;
  return reply
    .status(status)
    .header("content-type", "text/html; charset=utf-8")
    .header("cache-control", "no-store")
    .send(body);
}

function embedHeaders(reply: Reply) {
  if (replyAlreadySent(reply)) return reply;
  return reply
    .header("content-security-policy", `default-src 'none'; script-src 'sha256-${RESIZE_SCRIPT_HASH}'; style-src 'unsafe-inline'; img-src data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors *`)
    .header("referrer-policy", "no-referrer")
    .header("x-content-type-options", "nosniff");
}

function parseOgFile(value: string | undefined) {
  const match = /^([@A-Za-z0-9_-]{1,128})\.(png|svg)$/.exec(value ?? "");
  return match ? { id: match[1]!, legacy: match[2] === "svg" } : null;
}

function png(reply: Reply, body: Buffer, cache = "no-store") {
  return reply.status(200).header("content-type", OG_MIME)
    .header("cache-control", cache).header("x-content-type-options", "nosniff").send(body);
}

function redirectOg(reply: Reply, url: string) {
  return reply.status(308).header("location", url).header("cache-control", "no-store").send("");
}

function ogNotFound(reply: Reply, language: SupportedLanguage) {
  return reply.status(404).header("content-type", "text/plain; charset=utf-8")
    .header("x-content-type-options", "nosniff").send(translateServer(language, "errorNotFound"));
}

export function registerEmbedRoutes(fastify: FastifyLike, options: EmbedOptions) {
  const web = trimOrigin(options.webOrigin);
  const server = trimOrigin(options.serverOrigin);
  const { db } = options;
  const postById = (id: string) => readPublic(db, (tx) => fetchPost(tx, id));
  const profileBy = (key: ProfileKey) => readPublic(db, (tx) => fetchProfile(tx, key));
  const raster = options.loadRaster ?? loadPublicEmbedRaster;
  const readAvatar = (author: { id: string; image: string | null }) => author.image
    ? raster({ url: author.image, ownerId: author.id, kind: "avatar" }).catch(() => null) : Promise.resolve(null);
  const sameAvatar = (a: { id: string; image: string | null }, b: { id: string; image: string | null }) => a.id === b.id && a.image === b.image;
  const withPostAvatar = async (id: string) => {
    const initial = await postById(id);
    if (!initial) return null;
    if (!initial.author.image) return { post: initial, avatar: undefined };
    const avatar = await readAvatar(initial.author);
    const current = await postById(id);
    if (!current) return null;
    return { post: current, avatar: sameAvatar(initial.author, current.author) ? avatar ?? undefined : undefined };
  };
  const samePostSource = (a: PublicPost, b: PublicPost) =>
    JSON.stringify([a.id, a.content, a.author, a.imageUrl ?? null]) ===
    JSON.stringify([b.id, b.content, b.author, b.imageUrl ?? null]);
  const samePostCard = (a: PublicPost, b: PublicPost) => samePostSource(a, b) &&
    a.likeCount === b.likeCount && a.replyCount === b.replyCount && a.repostCount === b.repostCount;
  let activePreviews = 0;
  const getDynamic = (path: string, handler: (req: Request, reply: Reply) => Promise<unknown>) => {
    fastify.get(path, async (req, reply) => {
      if (activePreviews >= 16) return reply.status(429).header("cache-control", "no-store").header("retry-after", "5").send("");
      activePreviews++;
      try {
        if (options.allow && (!req.ip || !await options.allow(req.ip).catch(() => false))) {
          return reply.status(429).header("cache-control", "no-store").header("retry-after", "60").send("");
        }
        return await handler(req, reply);
      } finally { activePreviews--; }
    });
  };

  const homeShare = async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    const tagline = translateServer(language, "tagline");
    return html(reply, renderSharePage(
      {
        title: `${SITE_NAME} — ${tagline}`,
        description: translateServer(language, "description"),
        url: `${server}/s/`,
        image: `${server}/og/default.png?v=${OG_IMAGE_REVISION}`,
        imageType: OG_MIME,
        type: "website",
      },
      `${web}/`,
      translateServer(language, "homeBody", { tagline }),
      language,
    ));
  };
  fastify.get("/s/", homeShare);
  fastify.get("/s", homeShare);
  fastify.get("/s/home", homeShare);

  const postShare = async (req: Request, reply: Reply) => {
    reply.header("cache-control", "no-store");
    reply.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    reply.header("referrer-policy", "no-referrer");
    const language = requestLanguage(req);
    const result = await withPostAvatar(req.params.id ?? "");
    if (!result) return html(reply, renderNotFoundPage("post", server, language), 404);
    const { post, avatar } = result;
    const destination = `/posts/${encodeURIComponent(post.id)}`;
    const shareUrl = `${server}/s${destination}`;
    const image = ogImageUrl(server, "posts", post.id, language);
    const title = postTitle(post, language);
    const excerpt = plainTextSnippet(post.content, 320);
    return html(reply, renderSharePage(
      {
        title,
        description: [plainTextSnippet(post.content, 200), ...postCounts(post, language)].filter(Boolean).join(" · "),
        url: shareUrl,
        image,
        imageType: OG_MIME,
        type: "article",
        imageAlt: [title, excerpt].filter(Boolean).join(" · "),
        author: `${web}/profile/${encodeURIComponent(post.author.id)}`,
        publishedTime: post.createdAt.toISOString(),
        modifiedTime: post.editedAt?.toISOString(),
        oembedUrl: `${server}/oembed?url=${encodeURIComponent(shareUrl)}&format=json&lang=${language}`,
      },
      `${web}${destination}`,
      plainTextSnippet(post.content, 280),
      language,
      {
        signupUrl: `${web}/register?returnTo=${encodeURIComponent(destination)}`,
        createdAt: post.createdAt,
        replyCount: post.replyCount,
        likeCount: post.likeCount,
        repostCount: post.repostCount,
        author: post.author,
        avatar,
      },
    ));
  };
  getDynamic("/s/posts/:id", postShare);
  getDynamic("/posts/:id", postShare);
  getDynamic("/posts/:id/", postShare);

  const profileShare = (kind: "users" | "profiles") => async (req: Request, reply: Reply) => {
    reply.header("cache-control", "no-store");
    const language = requestLanguage(req);
    const value = kind === "profiles" ? req.params.id : req.params.username;
    if (!value || !/^[@A-Za-z0-9_-]{1,128}$/.test(value)) {
      return html(reply, renderNotFoundPage("profile", server, language), 404);
    }
    const profile = await profileBy(kind === "profiles" ? { id: value } : { username: value });
    if (!profile || (kind === "users" && !profile.username)) return html(reply, renderNotFoundPage("profile", server, language), 404);
    const shareKey = kind === "profiles" ? profile.id : profile.username!;
    const shareUrl = `${server}/s/${kind}/${encodeURIComponent(shareKey)}`;
    const image = ogImageUrl(server, kind, shareKey, language);
    const title = identityLabel(profile);
    const bio = profile.bio ? plainTextSnippet(profile.bio, 200) : "";
    const description = [bio, ...profileCounts(profile, language)].filter(Boolean).join(" · ");
    return html(reply, renderSharePage(
      {
        title,
        description,
        url: shareUrl,
        image,
        imageType: OG_MIME,
        type: "profile",
        profileUsername: profile.username ?? undefined,
        imageAlt: [translateServer(language, "profileOf", { name: profile.name }), bio].filter(Boolean).join(" · "),
        oembedUrl: `${server}/oembed?url=${encodeURIComponent(shareUrl)}&format=json&lang=${language}`,
      },
      `${web}/profile/${encodeURIComponent(profile.id)}`,
      bio,
      language,
      { profile },
    ));
  };
  getDynamic("/s/users/:username", profileShare("users"));
  getDynamic("/users/by-username/:username", profileShare("users"));
  getDynamic("/users/by-username/:username/", profileShare("users"));
  getDynamic("/s/profiles/:id", profileShare("profiles"));
  getDynamic("/profile/:id", profileShare("profiles"));
  getDynamic("/profile/:id/", profileShare("profiles"));

  getDynamic("/embed/posts/:id", async (req, reply) => {
    reply.header("cache-control", "no-store");
    const theme = normalizeTheme(req.query.theme);
    const language = requestLanguage(req);
    const result = await withPostAvatar(req.params.id ?? "");
    embedHeaders(reply);
    if (!result) return html(reply, renderEmbedNotFound("post", theme, language), 404);
    return html(reply, renderPostEmbed(result.post, { webOrigin: web, theme, language, avatar: result.avatar }));
  });

  const profileEmbed = (kind: "users" | "profiles") => async (req: Request, reply: Reply) => {
    reply.header("cache-control", "no-store");
    const theme = normalizeTheme(req.query.theme);
    const language = requestLanguage(req);
    const value = kind === "profiles" ? req.params.id : req.params.username;
    embedHeaders(reply);
    if (!value || !/^[@A-Za-z0-9_-]{1,128}$/.test(value)) {
      return html(reply, renderEmbedNotFound("profile", theme, language), 404);
    }
    const key = kind === "profiles" ? { id: value } : { username: value };
    const profile = await profileBy(key);
    if (!profile || (kind === "users" && !profile.username)) return html(reply, renderEmbedNotFound("profile", theme, language), 404);
    const avatar = await readAvatar(profile);
    const current = profile.image ? await profileBy(key) : profile;
    if (!current || (kind === "users" && !current.username)) return html(reply, renderEmbedNotFound("profile", theme, language), 404);
    return html(reply, renderUserEmbed(current, { webOrigin: web, theme, language, avatar: sameAvatar(profile, current) ? avatar ?? undefined : undefined }));
  };
  getDynamic("/embed/users/:username", profileEmbed("users"));
  getDynamic("/embed/profiles/:id", profileEmbed("profiles"));

  fastify.get("/og/default.png", async (_req, reply) => {
    return png(reply, await defaultOgPng(), "public, max-age=86400");
  });
  fastify.get("/og/default.svg", async (_req, reply) =>
    redirectOg(reply, `${server}/og/default.png?v=${OG_IMAGE_REVISION}`));

  getDynamic("/og/posts/:file", async (req, reply) => {
    reply.header("cache-control", "no-store");
    const language = requestLanguage(req);
    const file = parseOgFile(req.params.file);
    if (!file) return ogNotFound(reply, language);
    const post = await postById(file.id);
    if (!post) return ogNotFound(reply, language);
    if (file.legacy) return redirectOg(reply, ogImageUrl(server, "posts", post.id, language));
    const [avatar, media] = await Promise.all([
      readAvatar(post.author),
      post.imageUrl ? raster({ url: post.imageUrl, ownerId: post.author.id, kind: "post" }).catch(() => null) : Promise.resolve(null),
    ]);
    const draw = (value: PublicPost, showMetrics = true) => renderOgPng({
      kind: "post",
      heading: value.author.name,
      subheading: handle(value.author.username),
      body: plainTextSnippet(value.content, 320),
      metrics: showMetrics ? postMetrics(value, language) : undefined,
      avatar: sameAvatar(post.author, value.author) ? avatar ?? undefined : undefined,
      media: post.author.id === value.author.id && post.imageUrl === value.imageUrl ? media ?? undefined : undefined,
      tagline: translateServer(language, "tagline"),
    });
    let candidate = post;
    let bytes = await draw(candidate);
    let current = await postById(file.id);
    if (!current) return ogNotFound(reply, language);
    if (!samePostCard(candidate, current)) {
      // Retry at most once if content, identity or public actor/reply count
      // changed while loading/rendering; never return stale raster bytes.
      candidate = current;
      bytes = await draw(candidate);
      current = await postById(file.id);
      if (!current) return ogNotFound(reply, language);
      if (!samePostCard(candidate, current)) {
        // A busy public post may receive interactions while the card renders.
        // If only counts changed again, fall back to a freshly verified card
        // without counters. Never repeat stale or now-restricted counts.
        if (!samePostSource(candidate, current)) return ogNotFound(reply, language);
        candidate = current;
        bytes = await draw(candidate, false);
        current = await postById(file.id);
        if (!current || !samePostSource(candidate, current)) return ogNotFound(reply, language);
      }
    }
    return png(reply, bytes);
  });

  const profileImage = (kind: "users" | "profiles") => async (req: Request, reply: Reply) => {
    reply.header("cache-control", "no-store");
    const language = requestLanguage(req);
    const file = parseOgFile(req.params.file);
    if (!file) return ogNotFound(reply, language);
    const profile = await profileBy(kind === "profiles" ? { id: file.id } : { username: file.id });
    if (!profile || (kind === "users" && !profile.username)) return ogNotFound(reply, language);
    if (file.legacy) return redirectOg(reply, ogImageUrl(server, kind, kind === "profiles" ? profile.id : profile.username!, language));
    return png(reply, await renderOgPng({
      kind: "profile",
      heading: profile.name,
      subheading: handle(profile.username),
      body: (profile.bio && plainTextSnippet(profile.bio, 320)) || "",
      caption: profileCounts(profile, language).join(" · "),
      tagline: translateServer(language, "tagline"),
    }));
  };

  getDynamic("/og/users/:file", profileImage("users"));
  getDynamic("/og/profiles/:file", profileImage("profiles"));

  getDynamic("/oembed", async (req, reply) => {
    reply.header("cache-control", "no-store");
    const language = requestLanguage(req);
    reply.header("access-control-allow-origin", "*");
    const format = req.query.format ?? "json";
    if (format !== "json") {
      return reply.status(501).header("content-type", "application/json")
        .send(JSON.stringify({ error: translateServer(language, "errorOnlyJson") }));
    }
    const target = req.query.url ? parseOembedTarget(req.query.url, [web, server]) : null;
    if (!target) {
      return reply.status(404).header("content-type", "application/json")
        .send(JSON.stringify({ error: translateServer(language, "errorUnknownUrl") }));
    }
    const width = boundEmbedDimension(req.query.maxwidth, 560);
    const maxHeight = boundEmbedDimension(req.query.maxheight, 1200);

    if (target.kind === "post") {
      const post = await postById(target.id);
      if (!post) return reply.status(404).header("content-type", "application/json").send(JSON.stringify({ error: translateServer(language, "errorPostNotFound") }));
      const title = postTitle(post, language);
      const height = Math.min(maxHeight, postEmbedHeight(post, width));
      return reply.status(200).header("content-type", "application/json; charset=utf-8")
        .send(JSON.stringify({
          version: "1.0",
          type: "rich",
          provider_name: SITE_NAME,
          provider_url: web,
          title,
          author_name: post.author.name,
          author_url: `${server}/s/profiles/${encodeURIComponent(post.author.id)}`,
          ...oembedThumbnail(ogImageUrl(server, "posts", post.id, language)),
          html: oembedHtml(`${server}/embed/posts/${encodeURIComponent(post.id)}?lang=${language}`, title, width, height),
          width,
          height,
        }));
    }

    const profile = await profileBy(target);
    if (!profile || (!("id" in target) && !profile.username)) {
      return reply.status(404).header("content-type", "application/json").send(JSON.stringify({ error: translateServer(language, "errorProfileNotFound") }));
    }
    const title = identityLabel(profile);
    const height = Math.min(maxHeight, profileEmbedHeight(profile, width));
    const kind = Object.hasOwn(target, "id") ? "profiles" : "users";
    const shareKey = kind === "profiles" ? profile.id : profile.username!;
    return reply.status(200).header("content-type", "application/json; charset=utf-8")
      .send(JSON.stringify({
        version: "1.0",
        type: "rich",
        provider_name: SITE_NAME,
        provider_url: web,
        title,
        author_name: profile.name,
        author_url: `${server}/s/${kind}/${encodeURIComponent(shareKey)}`,
        ...oembedThumbnail(ogImageUrl(server, kind, shareKey, language)),
        html: oembedHtml(`${server}/embed/${kind}/${encodeURIComponent(shareKey)}?lang=${language}`, title, width, height),
        width,
        height,
      }));
  });

  fastify.get("/embed.js", async (req, reply) =>
    reply.status(200)
      .header("content-type", "application/javascript; charset=utf-8")
      .header("access-control-allow-origin", "*")
      .header("cache-control", "public, max-age=3600")
      .send(embedJsSource(requestLanguage(req))));

  fastify.get("/favicon.svg", async (_req, reply) =>
    reply.status(200).header("content-type", "image/svg+xml; charset=utf-8")
      .header("cache-control", "public, max-age=86400")
      .send(FAVICON_SVG));
}

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#FFFFFF"/><text x="14" y="44" font-family="system-ui, sans-serif" font-size="40" font-weight="700" fill="#0F1419">i<tspan fill="#1D9BF0">.</tspan></text></svg>
`;
