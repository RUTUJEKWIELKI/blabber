import { legalUiCopy } from "./i18n/legal-ui";
import { getLanguage } from "./preferences";

export const legalPaths = {
  terms: "/terms", privacy: "/privacy", guidelines: "/community-guidelines", cookies: "/cookies",
} as const;
export type LegalKind = keyof typeof legalPaths;
export type PolicyKind = Exclude<LegalKind, "cookies">;
export type PolicyLanguage = "en" | "pl";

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
export type LegalDocument = Record<PolicyLanguage, PolicyText> & {
  reviewedOn: string;
  // Publication is an explicit operator decision, separate from a copy review.
  effectiveOn: string | null;
};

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
