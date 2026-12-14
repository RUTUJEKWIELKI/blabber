import { ENV } from "../env";
import { translate } from "./i18n";
import { getLanguage } from "./preferences";

export type EmbedThemeChoice = "light" | "dark" | "auto";

export function serverOrigin(): string {
  return (ENV.VITE_SERVER_URL ?? "").replace(/\/+$/, "");
}

export function postShareUrl(postId: string, origin = serverOrigin()): string {
  return `${origin}/s/posts/${encodeURIComponent(postId)}?lang=${getLanguage()}`;
}

export function profileShareUrl(username: string, origin = serverOrigin()): string {
  return `${origin}/s/users/${encodeURIComponent(username.replace(/^@/, ""))}?lang=${getLanguage()}`;
}

export function postEmbedUrl(postId: string, theme: EmbedThemeChoice = "auto", origin = serverOrigin()): string {
  return `${origin}/embed/posts/${encodeURIComponent(postId)}?theme=${theme}&lang=${getLanguage()}`;
}

export function profileEmbedUrl(username: string, theme: EmbedThemeChoice = "auto", origin = serverOrigin()): string {
  return `${origin}/embed/users/${encodeURIComponent(username.replace(/^@/, ""))}?theme=${theme}&lang=${getLanguage()}`;
}

export type ShareTarget = {
  id: "facebook" | "x" | "telegram" | "whatsapp" | "linkedin" | "email";
  label: string;
  href: string;
};

/**
 * Share intents for services that support them. Discord has no share
 * intent — the UI copies the link and tells the user to paste it, which
 * is when Discord renders the Open Graph embed.
 */
export function shareTargets(url: string, text: string, emailLabel = translate(getLanguage(), "share.emailLabel")): ShareTarget[] {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  return [
    { id: "facebook", label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
    { id: "x", label: "X", href: `https://twitter.com/intent/tweet?text=${t}&url=${u}` },
    { id: "telegram", label: "Telegram", href: `https://t.me/share/url?url=${u}&text=${t}` },
    { id: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}` },
    { id: "linkedin", label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
    { id: "email", label: emailLabel, href: `mailto:?subject=${t}&body=${encodeURIComponent(`${text}\n\n${url}`)}` },
  ];
}

function escapeAttr(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

export function iframeEmbedCode(embedUrl: string, title: string, height = 240): string {
  return `<iframe src="${escapeAttr(embedUrl)}" title="${escapeAttr(title)}" width="560" height="${height}" style="border:0;max-width:100%" loading="lazy" allowfullscreen></iframe>`;
}

export function scriptEmbedCode(input: {
  postId?: string;
  username?: string;
  theme?: EmbedThemeChoice;
  shareUrl: string;
  label: string;
  origin?: string;
}): string {
  const origin = input.origin ?? serverOrigin();
  const theme = input.theme ?? "auto";
  const data = input.postId
    ? `data-post-id="${escapeAttr(input.postId)}"`
    : `data-username="${escapeAttr((input.username ?? "").replace(/^@/, ""))}"`;
  return `<blockquote class="incommon-embed" ${data} data-theme="${theme}"><a href="${escapeAttr(input.shareUrl)}">${escapeAttr(input.label)}</a></blockquote>\n<script async src="${escapeAttr(origin)}/embed.js"></script>`;
}
