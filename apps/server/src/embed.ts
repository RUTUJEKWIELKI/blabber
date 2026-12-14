/**
 * Public share / embed surfaces for incommon.
 *
 * These routes are intentionally unauthenticated so link crawlers
 * (Discord, Facebook, X, Telegram, ...) and third-party pages can render
 * previews. They expose ONLY data already visible to signed-in users:
 * post content, author name/username/avatar, like/reply counts, and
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
  likeCount: number;
  replyCount: number;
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
  /** null when the owner hid it (field visibility, Etap 5). */
  followerCount: number | null;
  followingCount: number;
};

type Db = {
  post: { findUnique: (args: unknown) => Promise<unknown> };
  // Beta 1: moderation-hidden posts must 404 on public surfaces too.
  postModeration?: { findMany: (args: unknown) => Promise<unknown> };
  user: { findFirst: (args: unknown) => Promise<unknown> };
  // Optional side tables (Etap 3 visibility, Etap 5 account state). When
  // the Prisma client predates them these are undefined and the checks
  // below fail open exactly like the in-app feed does pre-migration.
  postMetaSocial?: { findMany: (args: unknown) => Promise<unknown> };
  accountState?: { findUnique: (args: unknown) => Promise<unknown> };
};

export type EmbedOptions = {
  db: Db;
  /** Public origin of the web app, e.g. https://incommon.example */
  webOrigin: string;
  /** Public origin of this server, e.g. https://api.incommon.example */
  serverOrigin: string;
};

import { plainTextSnippet, richTextToPlainText } from "@blabber/api/lib/text";

import {
  formatServerDate,
  formatServerNumber,
  requestLanguage,
  translateServer,
  type SupportedLanguage,
} from "./i18n";
import { replyAlreadySent } from "./maintenance";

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

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

/** Linkify URLs, #hashtags and @mentions in already-escaped text. */
export function richTextHtml(content: string, webOrigin: string): string {
  const web = trimOrigin(webOrigin);
  return escapeHtml(content)
    .replace(/https?:\/\/[^\s<]+/g, (url) => {
      const clean = url.replace(/[.,;:!?)]+$/, "");
      const tail = url.slice(clean.length);
      return `<a href="${clean}" target="_blank" rel="noreferrer noopener">${clean}</a>${tail}`;
    })
    .replace(/(^|\s)#([\p{L}\p{N}_]+)/gu, (_m, pre, tag) =>
      `${pre}<a href="${web}/search?q=${encodeURIComponent(`#${tag}`)}" target="_blank" rel="noopener">#${tag}</a>`)
    .replace(/(^|\s)@([a-zA-Z0-9_]{3,20})/g, (_m, pre, user) =>
      `${pre}<a href="${web}/users/by-username/${user}" target="_blank" rel="noopener">@${user}</a>`);
}

type Meta = { title: string; description: string; url: string; image: string; imageType?: string; type: string; author?: string; publishedTime?: string; oembedUrl?: string; noindex?: boolean };

function metaTags(meta: Meta): string {
  const e = escapeHtml;
  const lines = [
    `<title>${e(meta.title)}</title>`,
    `<meta name="description" content="${e(meta.description)}" />`,
    meta.noindex ? `<meta name="robots" content="noindex" />` : "",
    `<meta name="theme-color" content="#1D9BF0" />`,
    `<link rel="canonical" href="${e(meta.url)}" />`,
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:type" content="${e(meta.type)}" />`,
    `<meta property="og:title" content="${e(meta.title)}" />`,
    `<meta property="og:description" content="${e(meta.description)}" />`,
    `<meta property="og:url" content="${e(meta.url)}" />`,
    `<meta property="og:image" content="${e(meta.image)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    meta.imageType ? `<meta property="og:image:type" content="${e(meta.imageType)}" />` : "",
    `<meta property="og:image:alt" content="${e(truncate(meta.description, 120))}" />`,
    meta.author ? `<meta property="article:author" content="${e(meta.author)}" />` : "",
    meta.publishedTime ? `<meta property="article:published_time" content="${e(meta.publishedTime)}" />` : "",
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${e(meta.title)}" />`,
    `<meta name="twitter:description" content="${e(meta.description)}" />`,
    `<meta name="twitter:image" content="${e(meta.image)}" />`,
    meta.oembedUrl
      ? `<link rel="alternate" type="application/json+oembed" href="${e(meta.oembedUrl)}" title="${e(meta.title)}" />`
      : "",
  ];
  return lines.filter(Boolean).join("\n    ");
}

const PAGE_CSS = `
  :root{color-scheme:light dark}
  body{margin:0;min-height:100svh;display:grid;place-items:center;background:#FFFFFF;color:#0F1419;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px;box-sizing:border-box}
  @media (prefers-color-scheme:dark){body{background:#000000;color:#E7E9EA}}
  main{max-width:34rem}
  .wordmark{font-family:system-ui,sans-serif;font-size:1.5rem;font-weight:700;letter-spacing:-.02em}
  .wordmark i{color:#1D9BF0;font-style:normal}
  @media (prefers-color-scheme:dark){.wordmark i{color:#1D9BF0}}
  p{line-height:1.6;color:inherit;opacity:.82}
  a.btn{display:inline-block;margin-top:8px;padding:12px 18px;border-radius:6px;background:#1D9BF0;color:#fff;text-decoration:none;font-weight:600}
`;

export function renderSharePage(meta: Meta, redirectTo: string, bodyText: string, language: SupportedLanguage = "en"): string {
  const e = escapeHtml;
  return `<!doctype html>
<html lang="${language}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    ${metaTags(meta)}
    <style>${PAGE_CSS}</style>
  </head>
  <body>
    <main>
      <p class="wordmark">incommon<i>.</i></p>
      <p>${e(bodyText)}</p>
      <p><a class="btn" href="${e(redirectTo)}">${e(translateServer(language, "openIn"))}</a></p>
    </main>
    <script>location.replace(${JSON.stringify(redirectTo)});</script>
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
      image: `${server}/og/default.svg`,
      imageType: "image/svg+xml",
      type: "website",
      noindex: true,
    },
    `${server}/s/`,
    translateServer(language, kind === "post" ? "postNotFound" : "profileNotFound"),
    language,
  );
}

/* ---------- OG SVG cards (1200x630) ---------- */

function wrapText(value: string, maxChars: number, maxLines: number): string[] {
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if ((line + " " + word).trim().length > maxChars && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else {
      line = (line + " " + word).trim();
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines) {
    const joined = lines.join(" ");
    if (joined.length < value.replace(/\s+/g, " ").trim().length) {
      lines[maxLines - 1] = `${(lines[maxLines - 1] ?? "").replace(/…$/, "")}…`;
    }
  }
  return lines.length ? lines : [""];
}

export function renderOgSvg(input: { heading: string; subheading?: string; body?: string }, language: SupportedLanguage = "en"): string {
  const e = escapeHtml;
  const bodyLines = input.body ? wrapText(input.body, 42, 4) : [];
  const bodySvg = bodyLines
    .map((line, i) => `<text x="84" y="${300 + i * 58}" font-family="system-ui, sans-serif" font-size="44" fill="#0F1419">${e(line)}</text>`)
    .join("\n  ");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${e(input.heading)}">
  <rect width="1200" height="630" fill="#FFFFFF"/>
  <rect x="0" y="0" width="14" height="630" fill="#1D9BF0"/>
  <text x="84" y="118" font-family="system-ui, sans-serif" font-size="46" font-weight="700" fill="#0F1419">incommon<tspan fill="#1D9BF0">.</tspan></text>
  <text x="84" y="196" font-family="system-ui, sans-serif" font-size="34" font-weight="600" fill="#0F1419">${e(truncate(input.heading, 48))}</text>
  ${input.subheading ? `<text x="84" y="242" font-family="system-ui, sans-serif" font-size="27" fill="#5B6B7A">${e(truncate(input.subheading, 60))}</text>` : ""}
  ${bodySvg}
  <text x="84" y="566" font-family="system-ui, sans-serif" font-size="25" fill="#5B6B7A">${e(translateServer(language, "tagline"))}</text>
</svg>
`;
}

/* ---------- iframe embed widgets ---------- */

function embedCss(theme: EmbedTheme): string {
  const dark = `
    --bg:#000000;--card:#16181C;--ink:#E7E9EA;--muted:#8B98A5;--line:#2F3336;--accent:#1D9BF0;--accent-ink:#FFFFFF;`;
  const light = `
    --bg:#FFFFFF;--card:#FFFFFF;--ink:#0F1419;--muted:#5B6B7A;--line:#E5E7EB;--accent:#1D9BF0;--accent-ink:#FFFFFF;`;
  const vars = theme === "dark" ? dark : theme === "light" ? light : `${light}
    @media (prefers-color-scheme:dark){:root{${dark}}}`;
  return `
  :root{${vars}color-scheme:${theme === "dark" ? "dark" : theme === "light" ? "light" : "light dark"}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
  .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin:0}
  a{color:var(--accent);text-decoration:none}
  a:hover{text-decoration:underline}
  .head{display:flex;gap:12px;align-items:center}
  .avatar{width:44px;height:44px;border-radius:50%;background:var(--accent);color:var(--accent-ink);display:grid;place-items:center;font-weight:700;flex:none;overflow:hidden}
  .avatar img{width:100%;height:100%;object-fit:cover}
  .name{font-weight:650;color:var(--ink)}
  .handle,.meta{color:var(--muted);font-size:.875rem}
  .content{margin:14px 0 0;font-size:1.0625rem;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
  .bio{margin:12px 0 0;line-height:1.6;overflow-wrap:anywhere}
  .foot{margin-top:16px;padding-top:12px;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;gap:16px;align-items:center;color:var(--muted);font-size:.875rem}
  .wordmark{margin-left:auto;font-family:system-ui,sans-serif;font-weight:700;color:var(--ink)}
  .wordmark i{color:var(--accent);font-style:normal}
  .stats{display:flex;gap:18px;flex-wrap:wrap}
  .stats b{color:var(--ink)}
  .quote{margin:14px 0 0;border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:6px;padding:12px 14px}
  .quote .qhead{font-size:.875rem}
  .quote .qcontent{margin:6px 0 0;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
  .poll{margin:16px 0 0;display:grid;gap:8px}
  .poll-option{position:relative;border:1px solid var(--line);border-radius:6px;padding:9px 12px;overflow:hidden}
  .poll-bar{position:absolute;inset:0 auto 0 0;background:var(--accent);opacity:.16}
  .poll-row{position:relative;display:flex;justify-content:space-between;gap:16px}
  .poll-pct{color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
  .poll-meta{color:var(--muted);font-size:.875rem}
  `;
}

const RESIZE_SCRIPT = `<script>
(function(){function send(){try{parent.postMessage({type:"incommon:embed-resize",height:document.documentElement.scrollHeight,href:location.href},"*")}catch(e){}}
addEventListener("load",send);addEventListener("resize",send);setTimeout(send,50);setTimeout(send,400);})();
</script>`;

function avatarHtml(name: string, image: string | null): string {
  if (isHttpUrl(image)) return `<span class="avatar"><img src="${escapeHtml(image)}" alt="" /></span>`;
  return `<span class="avatar" aria-hidden="true">${escapeHtml(initials(name))}</span>`;
}

function embedShell(title: string, theme: EmbedTheme, inner: string, language: SupportedLanguage = "en"): string {
  return `<!doctype html>
<html lang="${language}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>${escapeHtml(title)}</title>
    <style>${embedCss(theme)}</style>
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
        <p class="qcontent">${richTextHtml(richTextToPlainText(quoted.content), web)}</p>
      </blockquote>`;
}

function pollHtml(poll: PublicPoll, language: SupportedLanguage): string {
  const total = poll.options.reduce((sum, option) => sum + option.votes, 0);
  const options = poll.options
    .map((option) => {
      const pct = total > 0 ? Math.round((option.votes / total) * 100) : 0;
      return `<div class="poll-option"><span class="poll-bar" style="width:${pct}%"></span><span class="poll-row"><span>${escapeHtml(richTextToPlainText(option.label))}</span><span class="poll-pct">${formatServerNumber(language, pct)}% · ${formatServerNumber(language, option.votes)}</span></span></div>`;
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

export function renderPostEmbed(post: PublicPost, opts: { webOrigin: string; theme: EmbedTheme; language?: SupportedLanguage }): string {
  const language = opts.language ?? "en";
  const web = trimOrigin(opts.webOrigin);
  const postUrl = `${web}/posts/${encodeURIComponent(post.id)}`;
  const profileUrl = `${web}/users/${encodeURIComponent(post.author.id)}`;
  const date = formatServerDate(language, post.createdAt);
  const inner = `<article class="card">
      <div class="head">
        <a href="${escapeHtml(profileUrl)}" target="_blank" rel="noopener" aria-label="${escapeHtml(translateServer(language, "viewProfile", { name: post.author.name }))}">${avatarHtml(post.author.name, post.author.image)}</a>
        <div>
          <a class="name" href="${escapeHtml(profileUrl)}" target="_blank" rel="noopener">${escapeHtml(post.author.name)}</a>
          <div class="handle">${escapeHtml(handle(post.author.username))}${post.author.username ? " · " : ""}<time datetime="${post.createdAt.toISOString()}">${escapeHtml(date)}</time>${post.editedAt ? ` · ${escapeHtml(translateServer(language, "edited"))}` : ""}</div>
        </div>
      </div>
      <p class="content">${richTextHtml(richTextToPlainText(post.content), web)}</p>
      ${post.quotedPost ? quotedHtml(post.quotedPost, web) : ""}
      ${post.poll && post.poll.options.length > 0 ? pollHtml(post.poll, language) : ""}
      <div class="foot">
        <span>${escapeHtml(translateServer(language, "likes", { count: post.likeCount }))}</span>
        <span>${escapeHtml(translateServer(language, "replies", { count: post.replyCount }))}</span>
        <a href="${escapeHtml(postUrl)}" target="_blank" rel="noopener">${escapeHtml(translateServer(language, "openPost"))}</a>
        <a class="wordmark" href="${escapeHtml(postUrl)}" target="_blank" rel="noopener">incommon<i>.</i></a>
      </div>
    </article>`;
  return embedShell(translateServer(language, "onIncommon", { name: post.author.name }), opts.theme, inner, language);
}

export function renderUserEmbed(profile: PublicProfile, opts: { webOrigin: string; theme: EmbedTheme; language?: SupportedLanguage }): string {
  const language = opts.language ?? "en";
  const web = trimOrigin(opts.webOrigin);
  const profileUrl = `${web}/users/${encodeURIComponent(profile.id)}`;
  const location = [profile.city, profile.country].filter(Boolean).join(", ");
  const inner = `<section class="card" aria-label="${escapeHtml(translateServer(language, "profileOf", { name: profile.name }))}">
      <div class="head">
        <a href="${escapeHtml(profileUrl)}" target="_blank" rel="noopener" aria-label="${escapeHtml(translateServer(language, "viewProfile", { name: profile.name }))}">${avatarHtml(profile.name, profile.image)}</a>
        <div>
          <a class="name" href="${escapeHtml(profileUrl)}" target="_blank" rel="noopener">${escapeHtml(profile.name)}</a>
          <div class="handle">${escapeHtml(handle(profile.username))}</div>
        </div>
      </div>
      ${profile.bio ? `<p class="bio">${richTextHtml(richTextToPlainText(profile.bio), web)}</p>` : ""}
      ${location ? `<p class="meta">${escapeHtml(location)}</p>` : ""}
      ${isHttpUrl(profile.website) ? `<p class="meta"><a href="${escapeHtml(profile.website)}" target="_blank" rel="noreferrer noopener">${escapeHtml(profile.website)}</a></p>` : ""}
      <div class="foot">
        <span class="stats"><span>${escapeHtml(translateServer(language, "posts", { count: profile.postCount }))}</span>${profile.followerCount === null ? "" : `<span>${escapeHtml(translateServer(language, "followers", { count: profile.followerCount }))}</span>`}<span>${escapeHtml(translateServer(language, "following", { count: profile.followingCount }))}</span></span>
        <a class="wordmark" href="${escapeHtml(profileUrl)}" target="_blank" rel="noopener">incommon<i>.</i></a>
      </div>
    </section>`;
  return embedShell(translateServer(language, "onIncommon", { name: profile.name }), opts.theme, inner, language);
}

export function renderEmbedNotFound(kind: "post" | "profile", theme: EmbedTheme, language: SupportedLanguage = "en"): string {
  const inner = `<section class="card"><p class="content">${escapeHtml(translateServer(language, kind === "post" ? "postNotFound" : "profileNotFound"))}</p>
      <div class="foot"><span class="wordmark">incommon<i>.</i></span></div></section>`;
  return embedShell(translateServer(language, "notFoundTitle"), theme, inner, language);
}

/* ---------- oEmbed ---------- */

export type OembedTarget = { kind: "post"; id: string } | { kind: "user"; username: string };

export function parseOembedTarget(rawUrl: string): OembedTarget | null {
  let pathname: string;
  try {
    pathname = new URL(rawUrl).pathname;
  } catch {
    pathname = rawUrl.split("?")[0] ?? "";
  }
  const post = pathname.match(/^\/s\/posts\/([^/]+)\/?$/);
  if (post?.[1]) return { kind: "post", id: decodeURIComponent(post[1]) };
  const user = pathname.match(/^\/s\/users\/([^/]+)\/?$/);
  if (user?.[1]) return { kind: "user", username: decodeURIComponent(user[1]).replace(/^@/, "") };
  return null;
}

export function oembedHtml(embedUrl: string, title: string, width: number, height: number): string {
  return `<iframe src="${escapeHtml(embedUrl)}" title="${escapeHtml(title)}" width="${width}" height="${height}" style="border:0;max-width:100%" loading="lazy" allowfullscreen></iframe>`;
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
    var src = null, title = ${JSON.stringify(translateServer(language, "embedTitle"))}, height = 240;
    if (postId) {
      src = origin + "/embed/posts/" + encodeURIComponent(postId) + "?theme=" + encodeURIComponent(theme) + "&lang=" + encodeURIComponent(lang);
      title = ${JSON.stringify(translateServer(language, "postOnIncommon"))};
    } else if (username) {
      src = origin + "/embed/users/" + encodeURIComponent(username.replace(/^@/, "")) + "?theme=" + encodeURIComponent(theme) + "&lang=" + encodeURIComponent(lang);
      title = ${JSON.stringify(translateServer(language, "profileOnIncommon"))};
      height = 220;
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
    if (!data || data.type !== "incommon:embed-resize" || typeof data.height !== "number") return;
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

function isFuture(value: unknown): boolean {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  return !!date && !Number.isNaN(date.getTime()) && date.getTime() > Date.now();
}

function toDateOrNull(value: unknown): Date | null {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

type RawAuthor = PublicAuthor & { isPrivate?: boolean | null };

/**
 * Public surfaces may only show posts whose Etap 3 visibility is public
 * (or unset). Friends/close-friends/list/only-me posts 404 here exactly
 * like private-account posts. Missing table/client = pre-migration,
 * every post is plain public (same rule as lib/social.ts).
 */
async function nonPublicPostIds(db: Db, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const hidden = new Set<string>();
  // Beta 1: admin-hidden posts are not public, quoted ones included.
  if (db.postModeration) {
    try {
      const rows = (await db.postModeration.findMany({
        where: { postId: { in: ids } },
        select: { postId: true },
      })) as Array<{ postId: string }>;
      for (const row of rows) hidden.add(row.postId);
    } catch {
      /* pre-migration: nothing can be hidden yet */
    }
  }
  if (!db.postMetaSocial) return hidden;
  try {
    const rows = (await db.postMetaSocial.findMany({
      where: { postId: { in: ids } },
      select: { postId: true, visibility: true },
    })) as Array<{ postId: string; visibility: string | null }>;
    for (const row of rows) {
      if (row.visibility && row.visibility !== "public") hidden.add(row.postId);
    }
    return hidden;
  } catch {
    return hidden;
  }
}

/** Deactivated accounts (Etap 5) are hidden from public surfaces. */
async function accountStateOf(
  db: Db,
  userId: string,
): Promise<{ deactivatedAt: unknown; fieldVisibility: unknown } | null> {
  if (!db.accountState) return null;
  try {
    return (await db.accountState.findUnique({ where: { userId } })) as {
      deactivatedAt: unknown;
      fieldVisibility: unknown;
    } | null;
  } catch {
    return null;
  }
}

async function fetchPost(db: Db, id: string): Promise<PublicPost | null> {
  const post = (await db.post.findUnique({
    where: { id },
    select: {
      id: true, content: true, parentId: true, createdAt: true, editedAt: true, scheduledAt: true, deletedAt: true,
      author: { select: { id: true, name: true, username: true, image: true, isPrivate: true } },
      quotedPost: {
        select: {
          id: true, content: true, scheduledAt: true, deletedAt: true,
          author: { select: { id: true, name: true, username: true, image: true, isPrivate: true } },
        },
      },
      pollEndsAt: true,
      pollOptions: {
        orderBy: { position: "asc" },
        select: { id: true, label: true, position: true, _count: { select: { votes: true } } },
      },
      _count: { select: { likes: true, replies: { where: { deletedAt: null, moderation: { is: null } } } } },
    },
  })) as {
    id: string; content: string; parentId: string | null; createdAt: Date; editedAt: Date | null;
    scheduledAt?: unknown; deletedAt?: unknown; author: RawAuthor;
    quotedPost?: { id: string; content: string; scheduledAt?: unknown; deletedAt?: unknown; author: RawAuthor } | null;
    pollEndsAt?: unknown;
    pollOptions?: { id: string; label: string; votes?: unknown; _count?: { votes?: number } }[] | null;
    _count: { likes: number; replies: number };
  } | null;
  // Private accounts, future-scheduled and soft-deleted (trashed) posts
  // are not public. Admin-hidden is checked via nonPublicPostIds below.
  if (!post || post.author.isPrivate || isFuture(post.scheduledAt) || post.deletedAt) return null;
  // Friends-only (etc.) posts and deactivated authors are not public.
  const [hiddenIds, authorState] = await Promise.all([
    nonPublicPostIds(db, [post.id, ...(post.quotedPost ? [post.quotedPost.id] : [])]),
    accountStateOf(db, post.author.id),
  ]);
  if (hiddenIds.has(post.id) || authorState?.deactivatedAt) return null;

  const { isPrivate: _authorPrivate, ...author } = post.author;
  const quoted = post.quotedPost;
  const quotedPost: PublicQuotedPost | null =
    quoted && !quoted.author.isPrivate && !isFuture(quoted.scheduledAt) && !quoted.deletedAt && !hiddenIds.has(quoted.id)
      ? {
          id: quoted.id,
          content: quoted.content,
          author: {
            id: quoted.author.id, name: quoted.author.name,
            username: quoted.author.username, image: quoted.author.image,
          },
        }
      : null;

  const options = (post.pollOptions ?? []).map((option) => ({
    id: option.id,
    label: option.label,
    votes:
      typeof option._count?.votes === "number"
        ? option._count.votes
        : typeof option.votes === "number"
          ? option.votes
          : Array.isArray(option.votes)
            ? option.votes.length
            : 0,
  }));
  const poll: PublicPoll | null =
    options.length > 0 ? { endsAt: toDateOrNull(post.pollEndsAt), options } : null;

  return {
    id: post.id,
    content: post.content,
    parentId: post.parentId,
    createdAt: post.createdAt,
    editedAt: post.editedAt,
    author,
    likeCount: post._count.likes,
    replyCount: post._count.replies,
    quotedPost,
    poll,
  };
}

async function fetchProfile(db: Db, username: string): Promise<PublicProfile | null> {
  const user = (await db.user.findFirst({
    where: { username: username.replace(/^@/, "").toLowerCase() },
    select: {
      id: true, name: true, username: true, image: true, bio: true, website: true,
      city: true, country: true, createdAt: true, isPrivate: true,
      _count: {
        select: {
          posts: {
            where: {
              parentId: null,
              deletedAt: null,
              moderation: { is: null },
              OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }],
            },
          },
          followers: true, following: true,
        },
      },
    },
  })) as (Omit<PublicProfile, "joinedAt" | "postCount" | "followerCount" | "followingCount"> & {
    createdAt: Date; isPrivate?: boolean | null;
    _count: { posts: number; followers: number; following: number };
  }) | null;
  if (!user || user.isPrivate) return null;
  const state = await accountStateOf(db, user.id);
  if (state?.deactivatedAt) return null;
  const { isPrivate: _isPrivate, createdAt: _createdAt, _count: _counts, ...profile } = user;
  // Per-field visibility (Etap 5): public surfaces count as strangers,
  // so only "everyone" fields survive.
  const visibility = (state?.fieldVisibility ?? {}) as Record<string, string>;
  if (visibility.website && visibility.website !== "everyone") profile.website = null;
  if (visibility.location && visibility.location !== "everyone") {
    profile.city = null;
    profile.country = null;
  }
  const hideFollowers = Boolean(visibility.followers && visibility.followers !== "everyone");
  return {
    ...profile,
    joinedAt: user.createdAt,
    postCount: user._count.posts,
    followerCount: hideFollowers ? null : user._count.followers,
    followingCount: user._count.following,
  };
}

/* ---------- Fastify registration ---------- */

export type Reply = {
  status: (code: number) => Reply;
  header: (name: string, value: string) => Reply;
  send: (body: string) => unknown;
  /** Fastify sets this once send() ran; a second send throws. */
  sent?: boolean;
  raw?: { headersSent?: boolean; writableEnded?: boolean };
};
export type Request = {
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  headers?: Record<string, string | string[] | undefined>;
};
export type FastifyLike = { get: (path: string, handler: (req: Request, reply: Reply) => Promise<unknown>) => void };

function html(reply: Reply, body: string, status = 200, cache = "public, max-age=60, s-maxage=300") {
  if (replyAlreadySent(reply)) return reply;
  return reply
    .status(status)
    .header("content-type", "text/html; charset=utf-8")
    .header("cache-control", cache)
    .send(body);
}

function embedHeaders(reply: Reply) {
  if (replyAlreadySent(reply)) return reply;
  return reply
    .header("content-security-policy", "frame-ancestors *")
    .header("x-content-type-options", "nosniff");
}

export function registerEmbedRoutes(fastify: FastifyLike, options: EmbedOptions) {
  const web = trimOrigin(options.webOrigin);
  const server = trimOrigin(options.serverOrigin);
  const { db } = options;

  const homeShare = async (req: Request, reply: Reply) => {
    const language = requestLanguage(req);
    const tagline = translateServer(language, "tagline");
    return html(reply, renderSharePage(
      {
        title: `${SITE_NAME} — ${tagline}`,
        description: translateServer(language, "description"),
        url: `${server}/s/`,
        image: `${server}/og/default.svg?lang=${language}`,
        imageType: "image/svg+xml",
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

  fastify.get("/s/posts/:id", async (req, reply) => {
    const language = requestLanguage(req);
    const post = await fetchPost(db, req.params.id ?? "");
    if (!post) return html(reply, renderNotFoundPage("post", server, language), 404, "no-store");
    const shareUrl = `${server}/s/posts/${encodeURIComponent(post.id)}`;
    const image = isHttpUrl(post.author.image) ? post.author.image : `${server}/og/posts/${encodeURIComponent(post.id)}.svg`;
    const title = post.author.username
      ? translateServer(language, "onIncommonHandle", { name: post.author.name, handle: `@${post.author.username}` })
      : translateServer(language, "onIncommon", { name: post.author.name });
    return html(reply, renderSharePage(
      {
        title,
        description: plainTextSnippet(post.content, 200),
        url: shareUrl,
        image,
        imageType: image.endsWith(".svg") ? "image/svg+xml" : undefined,
        type: "article",
        author: post.author.name,
        publishedTime: post.createdAt.toISOString(),
        oembedUrl: `${server}/oembed?url=${encodeURIComponent(shareUrl)}&format=json`,
      },
      `${web}/posts/${encodeURIComponent(post.id)}`,
      plainTextSnippet(post.content, 280),
      language,
    ));
  });

  fastify.get("/s/users/:username", async (req, reply) => {
    const language = requestLanguage(req);
    const profile = await fetchProfile(db, req.params.username ?? "");
    if (!profile || !profile.username) return html(reply, renderNotFoundPage("profile", server, language), 404, "no-store");
    const shareUrl = `${server}/s/users/${encodeURIComponent(profile.username)}`;
    const image = isHttpUrl(profile.image) ? profile.image : `${server}/og/users/${encodeURIComponent(profile.username)}.svg`;
    const description = profile.bio
      ? plainTextSnippet(profile.bio, 200)
      : translateServer(language, "profileStats", {
          name: profile.name,
          handle: `@${profile.username}`,
          posts: translateServer(language, "posts", { count: profile.postCount }),
          followers: profile.followerCount === null ? "" : translateServer(language, "followers", { count: profile.followerCount }),
        });
    return html(reply, renderSharePage(
      {
        title: translateServer(language, "onIncommonHandle", { name: profile.name, handle: `@${profile.username}` }),
        description,
        url: shareUrl,
        image,
        imageType: image.endsWith(".svg") ? "image/svg+xml" : undefined,
        type: "profile",
        oembedUrl: `${server}/oembed?url=${encodeURIComponent(shareUrl)}&format=json`,
      },
      `${web}/users/${encodeURIComponent(profile.id)}`,
      description,
      language,
    ));
  });

  fastify.get("/embed/posts/:id", async (req, reply) => {
    const theme = normalizeTheme(req.query.theme);
    const language = requestLanguage(req);
    const post = await fetchPost(db, req.params.id ?? "");
    embedHeaders(reply);
    if (!post) return html(reply, renderEmbedNotFound("post", theme, language), 404, "no-store");
    return html(reply, renderPostEmbed(post, { webOrigin: web, theme, language }));
  });

  fastify.get("/embed/users/:username", async (req, reply) => {
    const theme = normalizeTheme(req.query.theme);
    const language = requestLanguage(req);
    const profile = await fetchProfile(db, req.params.username ?? "");
    embedHeaders(reply);
    if (!profile) return html(reply, renderEmbedNotFound("profile", theme, language), 404, "no-store");
    return html(reply, renderUserEmbed(profile, { webOrigin: web, theme, language }));
  });

  fastify.get("/og/default.svg", async (req, reply) => {
    const language = requestLanguage(req);
    return reply.status(200).header("content-type", "image/svg+xml; charset=utf-8")
      .header("cache-control", "public, max-age=86400")
      .send(renderOgSvg({ heading: translateServer(language, "tagline"), body: SITE_NAME }, language));
  });

  fastify.get("/og/posts/:file", async (req, reply) => {
    const language = requestLanguage(req);
    const id = (req.params.file ?? "").replace(/\.svg$/, "");
    const post = await fetchPost(db, id);
    if (!post) return reply.status(404).header("content-type", "text/plain; charset=utf-8").send(translateServer(language, "errorNotFound"));
    return reply.status(200).header("content-type", "image/svg+xml; charset=utf-8")
      .header("cache-control", "public, max-age=300, s-maxage=3600")
      .send(renderOgSvg({
        heading: post.author.name,
        subheading: handle(post.author.username),
        body: richTextToPlainText(post.content),
      }, language));
  });

  fastify.get("/og/users/:file", async (req, reply) => {
    const language = requestLanguage(req);
    const username = (req.params.file ?? "").replace(/\.svg$/, "");
    const profile = await fetchProfile(db, username);
    if (!profile) return reply.status(404).header("content-type", "text/plain; charset=utf-8").send(translateServer(language, "errorNotFound"));
    return reply.status(200).header("content-type", "image/svg+xml; charset=utf-8")
      .header("cache-control", "public, max-age=300, s-maxage=3600")
      .send(renderOgSvg({
        heading: profile.name,
        subheading: handle(profile.username),
        body: profile.bio ? richTextToPlainText(profile.bio) : [translateServer(language, "posts", { count: profile.postCount }), profile.followerCount === null ? null : translateServer(language, "followers", { count: profile.followerCount })].filter(Boolean).join(" · "),
      }, language));
  });

  fastify.get("/oembed", async (req, reply) => {
    const language = requestLanguage(req);
    reply.header("access-control-allow-origin", "*");
    const format = req.query.format ?? "json";
    if (format !== "json") {
      return reply.status(501).header("content-type", "application/json")
        .send(JSON.stringify({ error: translateServer(language, "errorOnlyJson") }));
    }
    const target = req.query.url ? parseOembedTarget(req.query.url) : null;
    if (!target) {
      return reply.status(404).header("content-type", "application/json")
        .send(JSON.stringify({ error: translateServer(language, "errorUnknownUrl") }));
    }
    const maxwidth = Number(req.query.maxwidth);
    const width = Number.isFinite(maxwidth) && maxwidth > 0 ? Math.min(560, Math.floor(maxwidth)) : 560;

    if (target.kind === "post") {
      const post = await fetchPost(db, target.id);
      if (!post) return reply.status(404).header("content-type", "application/json").send(JSON.stringify({ error: translateServer(language, "errorPostNotFound") }));
      const title = translateServer(language, "onIncommon", { name: post.author.name });
      return reply.status(200).header("content-type", "application/json; charset=utf-8")
        .header("cache-control", "public, max-age=300")
        .send(JSON.stringify({
          version: "1.0",
          type: "rich",
          provider_name: SITE_NAME,
          provider_url: web,
          title,
          author_name: post.author.name,
          author_url: post.author.username ? `${server}/s/users/${encodeURIComponent(post.author.username)}` : `${web}/users/${encodeURIComponent(post.author.id)}`,
          html: oembedHtml(`${server}/embed/posts/${encodeURIComponent(post.id)}?lang=${language}`, title, width, 240),
          width,
          height: 240,
        }));
    }

    const profile = await fetchProfile(db, target.username);
    if (!profile || !profile.username) {
      return reply.status(404).header("content-type", "application/json").send(JSON.stringify({ error: translateServer(language, "errorProfileNotFound") }));
    }
    const title = translateServer(language, "onIncommonHandle", { name: profile.name, handle: `@${profile.username}` });
    return reply.status(200).header("content-type", "application/json; charset=utf-8")
      .header("cache-control", "public, max-age=300")
      .send(JSON.stringify({
        version: "1.0",
        type: "rich",
        provider_name: SITE_NAME,
        provider_url: web,
        title,
        author_name: profile.name,
        author_url: `${server}/s/users/${encodeURIComponent(profile.username)}`,
        html: oembedHtml(`${server}/embed/users/${encodeURIComponent(profile.username)}?lang=${language}`, title, width, 220),
        width,
        height: 220,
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
