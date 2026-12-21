import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { inviteDisplayName, renderInviteCardPng, type InviteCardArtwork } from "./invite-card-png";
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
const css = `:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;background:#f1f3f6;color:#182232}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1rem;box-sizing:border-box}main{width:min(100%,36rem);border:1px solid #dce1ea;border-radius:20px;background:#fff;overflow:hidden}img{display:block;width:100%;height:auto}section{padding:clamp(1rem,5vw,2rem)}h1{font-size:clamp(1.45rem,6vw,2rem);line-height:1.15;margin:0}p{margin:.65rem 0 1.15rem;color:#445366}a{display:inline-flex;min-height:44px;align-items:center;box-sizing:border-box;padding:.5rem 1rem;border-radius:10px;background:#165eab;color:white;text-decoration:none;font-weight:650}a:hover{text-decoration:underline}a:focus-visible{outline:2px solid currentColor;outline-offset:3px}@media(prefers-color-scheme:dark){:root{background:#121923;color:#edf2f8}main{background:#1b2634;border-color:#354259}p{color:#c6d0df}a{background:#9cd0ff;color:#132032}}`;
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
    const title = escape(name || translateInvitePreview(language, titleKey));
    const description = escape(translateInvitePreview(language, detail));
    const localImage = details && name ? `/og/invite-card/${details.publicId}.png` : `/invite-art/${card}-v1.png`;
    const image = escape(origin + localImage);
    // No canonical/og:url/oEmbed redirect: a code is a credential, not an
    // ID for another service to fetch. The asset ID cannot join a group.
    // Only the local, explicit CTA contains the original chat invite.
    const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · incommon</title><meta name="description" content="${description}"><meta property="og:site_name" content="incommon"><meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:image" content="${image}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${title}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${image}"><meta name="twitter:image:alt" content="${title}"><style>${css}</style></head>
<body><main><img src="${localImage}" alt="" width="1200" height="630" referrerpolicy="no-referrer"><section><h1>${title}</h1><p>${description}</p><a rel="noreferrer" href="${escape(destination)}">${escape(translateInvitePreview(language, "openIn"))}</a></section></main>${card === "community" ? `<script>${communityScript}</script>` : ""}</body></html>`;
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
    const publicId = /^([A-Za-z0-9_-]{32})\.png$/.exec(request.params.file)?.[1];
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
            const png = await renderInviteCardPng(detail, translateInvitePreview(languageFor(request), "invitePreview.chatTitle"));
            // Revocation or invite rotation during the native render wins.
            if (await readers.current(publicId, detail.name)) return reply.type(OG_MIME).send(png);
          }
        }
      } catch { /* Private data must not appear in renderer/DB diagnostics. */ }
      finally { activeImageRequests--; }
    }
    return reply.code(404).type(OG_MIME).send(await defaultOgPng());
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
