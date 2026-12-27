import { describe, expect, it } from "vitest";
import guidelines from "@/content/legal/community-guidelines.json";
import privacy from "@/content/legal/privacy.json";
import terms from "@/content/legal/terms.json";
import { resolvePolicyLocale, safeLegalHref, type LegalDocument } from "./legal-policy";
import { SUPPORTED_LANGUAGES } from "./preferences";

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const documents: Record<string, LegalDocument> = { terms, privacy, guidelines };
describe.each(Object.entries(documents))("%s policy content", (_name, policy) => {
  it("uses explicit dates without publishing an effective document", () => {
    expect(isCalendarDate(policy.reviewedOn)).toBe(true);
    expect(policy.effectiveOn).toBeNull();
    expect(Object.keys(policy).filter(k => k !== "reviewedOn" && k !== "effectiveOn").sort()).toEqual([...SUPPORTED_LANGUAGES].sort());
  });

  it.each(SUPPORTED_LANGUAGES)("has full %s text, stable anchors and exactly the source link destinations", locale => {
    const content = policy[locale];
    expect(content).toBeDefined();
    if (!content) throw new Error(`Missing translation: ${locale}`);
    expect(resolvePolicyLocale(policy, locale)).toBe(locale);
    expect(content.title.trim()).not.toBe("");
    expect(content.lead.trim()).not.toBe("");
    const ids = content.sections.map(({ id }) => id);
    expect(ids).toEqual(policy.en.sections.map(({ id }) => id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const [i, section] of content.sections.entries()) {
      const original = policy.en.sections[i]!;
      expect(section.id).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
      expect(["tresc", "policy-language"]).not.toContain(section.id);
      expect(section.title.trim()).not.toBe("");
      expect(section.paragraphs.length).toBe(original.paragraphs.length);
      expect(section.paragraphs.length).toBeGreaterThan(0);
      for (const text of section.paragraphs) {
        expect(text.trim()).not.toBe("");
        if (locale !== "en") expect(original.paragraphs).not.toContain(text);
      }
      expect((section.links ?? []).map(l => l.href)).toEqual((original.links ?? []).map(l => l.href));
      for (const link of section.links ?? []) {
        expect(link.label.trim()).not.toBe("");
        expect(safeLegalHref(link.href)).toBeDefined();
      }
    }
  });
});
