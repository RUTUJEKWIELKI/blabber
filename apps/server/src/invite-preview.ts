import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { INVITE_HERO_HEIGHT, INVITE_HERO_WIDTH, inviteDisplayName, renderInviteCardPng, renderInviteHeroPng, type InviteCardArtwork } from "./invite-card-png";
import { defaultOgPng, OG_MIME } from "./og-png";
import { invitePreviewLanguage, translateInvitePreview } from "./invite-preview-i18n";

declare module "fastify" {
  interface FastifyContextConfig {
    invitePreview?: true;
  }
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const previewId = /^[A-Za-z0-9_-]{32}$/;
const chatCode = /^[a-f0-9]{48}$/;
const betaCode = /^BETA-[A-Z2-9]{5}-[A-Z2-9]{5}$/i;
const css = `
:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;--page:#eef3f8;--card:#fff;--edge:#d7e1eb;--ink:#0b1725;--muted:#52647a;--blue:#1257a0;--on-blue:#fff;--shadow:rgb(8 20 40/.10);background:var(--page);color:var(--ink)}
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:clamp(.65rem,4vw,2rem);background:radial-gradient(ellipse at 70% 8%,rgb(121 221 245/.15),transparent 54%)}
main{width:min(100%,39rem);min-width:0;padding:clamp(.8rem,4vw,1.3rem);border:1px solid var(--edge);border-radius:1.4rem;background:var(--card);box-shadow:0 12px 40px var(--shadow)}
header{display:flex;align-items:center;padding:.1rem .25rem .95rem;font-size:1.25rem;font-weight:780;line-height:1.2;letter-spacing:-.05em}.brand-dot{color:var(--blue)}
.hero{aspect-ratio:1096/324;position:relative;overflow:hidden;border-radius:.9rem;background:radial-gradient(ellipse at 75% 30%,#18364c,#0b1725 78%)}
.hero img{display:block;width:100%;height:100%;object-fit:cover}.hero[data-personalized]{background:radial-gradient(ellipse at 75% 30%,#18364c,#0b1725 78%)}
.motif{position:absolute;inset:0;z-index:1;display:grid;place-items:center}.symbol{position:relative;width:24%;aspect-ratio:1;display:grid;place-items:center}.symbol i{display:block;position:absolute;background:#79ddf5}.symbol-chat i:nth-child(1){width:74%;height:48%;border-radius:30%;top:20%;left:5%;background:#bed0df}.symbol-chat i:nth-child(1)::after{content:"";position:absolute;width:18%;height:25%;background:inherit;bottom:-13%;left:16%;border-radius:25%}.symbol-chat i:nth-child(2){width:56%;height:40%;border-radius:30%;top:47%;right:2%;box-shadow:0 0 0 3px #0b1725}.symbol-chat i:nth-child(2)::after{content:"";position:absolute;width:17%;height:26%;background:inherit;bottom:-14%;right:14%;border-radius:25%}.symbol-chat i:nth-child(3){display:none}
.symbol-beta i:nth-child(1){width:40%;height:76%;border:3px solid #bed0df;border-radius:20%;background:#11253a;top:12%;left:27%}.symbol-beta i:nth-child(2){width:24%;height:64%;top:18%;left:32%;border-radius:16%}.symbol-beta i:nth-child(3){width:6%;aspect-ratio:1;top:47%;left:46%;border-radius:50%;background:#0b1725}
.symbol-community i{width:36%;height:26%;border-radius:45% 45% 26% 26%;background:#bed0df;top:57%;left:3%}.symbol-community i::before{content:"";position:absolute;left:18%;bottom:115%;width:64%;aspect-ratio:1;border-radius:50%;background:inherit}.symbol-community i:nth-child(2){left:61%}.symbol-community i:nth-child(3){width:40%;height:33%;left:30%;top:57%;background:#79ddf5;box-shadow:0 0 0 2px #0b1725}
section{padding:clamp(1.05rem,4vw,1.6rem) .25rem .3rem;min-width:0}h1{font-size:clamp(1.55rem,5.6vw,2.38rem);line-height:1.14;letter-spacing:-.045em;margin:0;overflow-wrap:anywhere}p{margin:.65rem 0 0;color:var(--muted);max-width:49ch;overflow-wrap:anywhere}
a{display:inline-flex;min-height:48px;max-width:100%;gap:1rem;align-items:center;justify-content:center;margin-top:1.35rem;padding:.65rem 1.05rem;border-radius:.75rem;background:var(--blue);color:var(--on-blue);text-decoration:none;font-weight:680;overflow-wrap:anywhere}a:hover{text-decoration:underline;text-underline-offset:.18em}a:focus-visible{outline:2px solid var(--blue);outline-offset:3px}
@media(max-width:25rem){a{width:100%;justify-content:space-between}main{border-radius:1.1rem}}
@media(prefers-color-scheme:dark){:root{--page:#0b1725;--card:#11253a;--edge:#2b4358;--ink:#f5f1e8;--muted:#bed0df;--blue:#79ddf5;--on-blue:#0b1725;--shadow:rgb(0 0 0/.25)}}
`;
// A retired artwork-only hero leaves the CSS fallback behind, not an old OG card.
const emptyHeroPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==", "base64");
// The sole script carries a Community fragment the server cannot see. It
// updates a same-origin path only and only if the existing shape is valid.
const communityScript = `if (/^#join=[A-Za-z0-9_-]{43}$/.test(location.hash)) document.querySelector("main a").href = "/register" + location.hash;`;
const cspHash = (value: string) => `'sha256-${createHash("sha256").update(value).digest("base64")}'`;
const cards = {
  chat: { titleKey: "invitePreview.chatTitle", detail: "invitePreview.chatDetail" },
  beta: { titleKey: "invitePreview.betaTitle", detail: "invitePreview.betaDetail" },
  community: { titleKey: "invitePreview.communityTitle", detail: "invitePreview.communityDetail" },
} as const;

type Kind = keyof typeof cards;
type PreviewQuery = { invite?: unknown; invite_card?: unknown; lang?: unknown };

type InviteCardMetadata = { publicId: string; name: string };
export type InviteReaders = {
  metadata: (inviteToken: string) => Promise<InviteCardMetadata | null>;
  artwork: (publicId: string) => Promise<InviteCardArtwork | null>;
  current: (publicId: string, renderedName: string) => Promise<boolean>;
  allow: (ip: string) => Promise<boolean>;
};

function languageFor(request: FastifyRequest) {
  const query = request.query as PreviewQuery;
  return invitePreviewLanguage(typeof query.lang === "string" ? query.lang : undefined, request.headers["accept-language"]);
}

export function registerInvitePreviewRoutes(app: FastifyInstance, webOrigin: string, readers?: InviteReaders) {
  const origin = new URL(webOrigin).origin;
  let activeImageRequests = 0;
  function replyPreview(request: FastifyRequest, reply: FastifyReply, card: Kind | null, destination = "/", details: InviteCardMetadata | null = null) {
    // The default is identical for a private, rotated, expired or unknown
    // invitation. Only a separate, live administrator opt-in can change it.
    reply.headers({
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow, noarchive",
      "content-security-policy": `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self'; style-src ${cspHash(css)}; script-src ${card === "community" ? cspHash(communityScript) : "'none'"}`,
    });
    if (!card) return reply.code(404).send({ error: "invitation_unavailable" });
    const language = languageFor(request);
    const { titleKey, detail } = cards[card];
    const name = details && previewId.test(details.publicId) ? inviteDisplayName(details.name) : "";
    const inviteTitle = escape(translateInvitePreview(language, titleKey));
    const title = name ? escape(name) : inviteTitle;
    const description = escape(translateInvitePreview(language, detail));
    const localImage = details && name ? `/og/invite-card/${details.publicId}-v2.png` : `/invite-art/${card}-v2.png`;
    const image = escape(origin + localImage);
    const hero = details && name
      ? `<img src="/og/invite-card/${details.publicId}-hero-v2.png" alt="" width="${INVITE_HERO_WIDTH}" height="${INVITE_HERO_HEIGHT}" referrerpolicy="no-referrer">`
      : `<span class="motif"><span class="symbol symbol-${card}"><i></i><i></i><i></i></span></span>`;
    // No canonical/og:url/oEmbed redirect: a code is a credential, not an
    // ID for another service to fetch. The asset ID cannot join a group.
    // Only the local, explicit CTA contains the original chat invite.
    const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · incommon</title><meta name="description" content="${description}"><meta property="og:site_name" content="incommon"><meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:image" content="${image}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${title}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${image}"><meta name="twitter:image:alt" content="${title}"><style>${css}</style></head>
<body><main><header>incommon<span class="brand-dot">.</span></header><div class="hero" aria-hidden="true"${name ? ' data-personalized=""' : ""}>${hero}</div><section><h1 dir="auto">${title}</h1>${name ? "" : `<p>${description}</p>`}<a rel="noreferrer" href="${escape(destination)}"><span>${escape(translateInvitePreview(language, "openIn"))}</span><span aria-hidden="true">→</span></a></section></main>${card === "community" ? `<script>${communityScript}</script>` : ""}</body></html>`;
    return reply.type("text/html; charset=utf-8").send(html);
  }
  const options = { config: { invitePreview: true } } as const;
  for (const path of ["/messages", "/messages/"]) app.get<{ Querystring: PreviewQuery }>(path, options, async (request, reply) => {
    const code = request.query.invite;
    if (typeof code !== "string" || !chatCode.test(code)) return replyPreview(request, reply, null);
    // The app submits a join only after review; the fragment is never sent
    // with an asset request, auth callback, or app-shell request.
    let details: InviteCardMetadata | null = null;
    try {
      if (readers && await readers.allow(request.ip)) details = await readers.metadata(code);
    } catch { /* No logging of query credentials or DB parameters. */ }
    return replyPreview(request, reply, "chat", `/messages#invite=${code}`, details);
  });
  app.get<{ Params: { file: string } }>("/og/invite-card/:file", options, async (request, reply) => {
    const [, publicId, hero] = /^([A-Za-z0-9_-]{32})(-hero)?(?:-v2)?\.png$/.exec(request.params.file) ?? [];
    reply.headers({
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow, noarchive",
    });
    if (readers && publicId && activeImageRequests < 4) {
      activeImageRequests++;
      try {
        if (await readers.allow(request.ip)) {
          const detail = await readers.artwork(publicId);
          if (detail && inviteDisplayName(detail.name)) {
            const png = hero
              ? await renderInviteHeroPng(detail)
              : await renderInviteCardPng(detail);
            // Revocation or invite rotation during the native render wins.
            if (await readers.current(publicId, detail.name)) return reply.type(OG_MIME).send(png);
          }
        }
      } catch { /* Private data must not appear in renderer/DB diagnostics. */ }
      finally { activeImageRequests--; }
    }
    return reply.code(404).type(OG_MIME).send(hero ? emptyHeroPng : await defaultOgPng());
  });
  for (const path of ["/register", "/register/"]) app.get<{ Querystring: PreviewQuery }>(path, options, async (request, reply) => {
    const { invite, invite_card } = request.query;
    if (typeof invite === "string" && betaCode.test(invite)) {
      // Preserve the existing account-admission form; the marker only skips
      // the preview wrapper and has no authentication or invitation meaning.
      return replyPreview(request, reply, "beta", `/register?invite=${invite.toUpperCase()}&invite_continue=1`);
    }
    if (invite === undefined && invite_card === "community") {
      return replyPreview(request, reply, "community", "/register");
    }
    return replyPreview(request, reply, null);
  });
}
