import { legalUiCopy } from "./i18n/legal-ui";
import { getLanguage, isSupportedLanguage, type LanguagePreference } from "./preferences";

export const legalPaths = {
  terms: "/terms", privacy: "/privacy", guidelines: "/community-guidelines", cookies: "/cookies",
} as const;
export type LegalKind = keyof typeof legalPaths;
export type PolicyKind = Exclude<LegalKind, "cookies">;
export type PolicyLanguage = LanguagePreference;

export interface PolicyText {
  title: string;
  lead: string;
  sections: readonly {
    id: string;
    title: string;
    paragraphs: readonly string[];
    links?: readonly { label: string; href: string }[];
  }[];
}
export type LegalDocument = Partial<Record<PolicyLanguage, PolicyText>> & Record<"en" | "pl", PolicyText> & {
  reviewedOn: string;
  // Publication is an explicit operator decision, separate from a copy review.
  effectiveOn: string | null;
};

const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

// The imported English source is checked independently. An unexpected or
// incomplete translation must never put an English draft under the wrong lang.
export function resolvePolicyLocale(document: LegalDocument, requested: string): PolicyLanguage {
  if (!isSupportedLanguage(requested) || !Object.hasOwn(document, requested)) return "en";
  const text = document[requested];
  if (!text || !nonempty(text.title) || !nonempty(text.lead) || !Array.isArray(text.sections) ||
      text.sections.length === 0 || text.sections.length !== document.en.sections.length) return "en";

  const complete = text.sections.every((section, index) => {
    const source = document.en.sections[index]!;
    if (!section || section.id !== source.id || !nonempty(section.title) || !Array.isArray(section.paragraphs) ||
        section.paragraphs.length !== source.paragraphs.length || !section.paragraphs.every(nonempty)) return false;
    return section.links === undefined || (Array.isArray(section.links) && section.links.every(
      (link: { href?: unknown; label?: unknown } | null) => link && nonempty(link.href) && nonempty(link.label),
    ));
  });
  return complete ? requested : "en";
}

export function legalHead(kind: PolicyKind) {
  return { meta: [
    { title: legalUiCopy(getLanguage())[kind] + " | incommon" },
    { name: "robots", content: "noindex,follow" },
  ] };
}

export function safeLegalHref(href: string) {
  if (href !== href.trim() || /[\s\\]/u.test(href) || Array.from(href).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return;
  if (href.startsWith("/") && !href.startsWith("//")) return href;
  if (!href.startsWith("https://")) return;
  try {
    const url = new URL(href);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // Omit malformed link targets without losing the text of the policy.
  }
}
