import { SUPPORTED_LANGUAGES, translateServer, type SupportedLanguage } from "./i18n";
import extra from "./invite-preview-messages.json" with { type: "json" };

// Only invite cards use these additional languages. Static art is shared;
// this copy supplies the page title, description, CTA, and metadata.
const keys = [
  "invitePreview.chatTitle", "invitePreview.chatDetail",
  "invitePreview.betaTitle", "invitePreview.betaDetail",
  "invitePreview.communityTitle", "invitePreview.communityDetail", "openIn",
] as const;
type Key = (typeof keys)[number];
export type InvitePreviewLanguage = SupportedLanguage | keyof typeof extra;
const canonical = new Map<string, InvitePreviewLanguage>(
  [...SUPPORTED_LANGUAGES, ...Object.keys(extra) as (keyof typeof extra)[]].map(locale => [locale.toLowerCase(), locale]),
);

function match(raw: string): InvitePreviewLanguage | undefined {
  const tag = raw.trim().toLowerCase();
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(tag)) return;
  const exact = canonical.get(tag);
  if (exact) return exact;
  const [base, ...subtags] = tag.split("-");
  if (base === "zh") {
    if (subtags.includes("hant")) return "zh-Hant";
    if (subtags.includes("hans")) return "zh-Hans";
    return subtags.some(part => part === "tw" || part === "hk" || part === "mo") ? "zh-Hant" : "zh-Hans";
  }
  if (base === "pt") return "pt-BR";
  if (base === "no") return "nb";
  return canonical.get(base!);
}

export function invitePreviewLanguage(query?: string, acceptLanguage?: string | string[]): InvitePreviewLanguage {
  const explicit = query && match(query);
  if (explicit) return explicit;
  const header = (Array.isArray(acceptLanguage) ? acceptLanguage.join(",") : acceptLanguage) ?? "";
  const choices = header.split(",").map(entry => {
    const [tag = "", ...params] = entry.trim().split(";");
    const weight = params.map(value => value.trim()).find(value => value.startsWith("q="));
    const q = weight === undefined ? 1 : Number(weight.slice(2));
    return { tag, q };
  }).filter(({ q }) => q > 0 && q <= 1).sort((a, b) => b.q - a.q);
  for (const { tag } of choices) {
    const selected = match(tag);
    if (selected) return selected;
  }
  return "en";
}

function isExtra(language: InvitePreviewLanguage): language is keyof typeof extra {
  return Object.hasOwn(extra, language);
}

export function translateInvitePreview(language: InvitePreviewLanguage, key: Key): string {
  return isExtra(language) ? extra[language][keys.indexOf(key)]! : translateServer(language, key);
}
