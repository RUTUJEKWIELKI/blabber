import { describe, expect, it } from "vitest";
import guidelines from "@/content/legal/community-guidelines.json";
import privacy from "@/content/legal/privacy.json";
import terms from "@/content/legal/terms.json";
import { safeLegalHref, type LegalDocument } from "./legal-policy";

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const documents: Record<string, LegalDocument> = { terms, privacy, guidelines };
describe.each(Object.entries(documents))("%s policy content", (_name, policy) => {
  it("uses explicit review/effective dates and the same stable section IDs in both versions", () => {
    expect(isCalendarDate(policy.reviewedOn)).toBe(true);
    // No operator approval or final policy has been verified for this release.
    expect(policy.effectiveOn).toBeNull();
    const ids = policy.en.sections.map(({ id }) => id);
    expect(ids.length).toBeGreaterThan(0);
    expect(policy.pl.sections.map(({ id }) => id)).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
      expect(["tresc", "policy-language"]).not.toContain(id);
    }
  });

  it("includes readable content and valid link targets in both languages", () => {
    for (const content of [policy.en, policy.pl]) {
      expect(content.title.trim()).not.toBe("");
      expect(content.lead.trim()).not.toBe("");
      for (const section of content.sections) {
        expect(section.title.trim()).not.toBe("");
        expect(section.paragraphs.length).toBeGreaterThan(0);
        for (const text of section.paragraphs) expect(text.trim()).not.toBe("");
        for (const link of section.links ?? []) {
          expect(link.label.trim()).not.toBe("");
          expect(safeLegalHref(link.href)).toBeDefined();
        }
      }
    }
  });
});
