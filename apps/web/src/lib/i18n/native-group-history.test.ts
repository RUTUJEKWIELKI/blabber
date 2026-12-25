import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeGroupCopy } from "./native-group";
import { nativeHistoryCopy } from "./native-history";

describe("native group and read-only archive localization",()=>{
  it.each([nativeGroupCopy, nativeHistoryCopy])("contains complete, distinct translations for all 26 languages", copy=>{
    const keys=Object.keys(copy("en")).sort();
    const tuples=SUPPORTED_LANGUAGES.map(language=>{
      const labels=copy(language);
      expect(Object.keys(labels).sort(),language).toEqual(keys);
      for(const value of Object.values(labels)) expect(value.trim().length,language).toBeGreaterThan(0);
      return JSON.stringify(labels);
    });
    expect(new Set(tuples).size).toBe(26);
  });
  it("keeps independent per-device verification, ordinary text, and restored archive boundaries clear",()=>{
    expect(nativeGroupCopy("en").boundary).toContain("all selected devices agree and verify each other");
    expect(nativeGroupCopy("en").verify).toContain("independent channel");
    expect(nativeGroupCopy("en").boundary).toContain("Ordinary messages are unchanged.");
    const archive=nativeHistoryCopy("en");
    expect(archive.boundary).toContain("not live encryption keys");
    expect(archive.boundary).toContain("does not prove original sender authenticity");
    expect(archive.replace).toContain("old recovery key will not open the new copy");
    expect(archive.readOnly).toContain("read-only");
    expect(archive.deleteWarning).toContain("copies are not erased");
  });
});
