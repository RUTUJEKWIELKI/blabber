import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeRequiredLegacyCopy } from "./native-required-legacy";

describe("existing mandatory encryption boundaries",()=>{
  it("translates all messaging transition, archive, held draft and upload drain labels",()=>{
    const en=nativeRequiredLegacyCopy("en");
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for(const language of SUPPORTED_LANGUAGES){
      const copy=nativeRequiredLegacyCopy(language);
      expect(Object.keys(copy).sort(),language).toEqual(Object.keys(en).sort());
      for(const value of Object.values(copy)) expect(value.trim().length,language).toBeGreaterThan(0);
      if(language!=="en")expect(copy.boundary,language).not.toBe(en.boundary);
    }
    expect(en.boundary).toContain("server-readable");
    expect(en.heldBoundary).toContain("will not be sent automatically");
    expect(en.heldDraft).toContain("not sent");
    expect(en.uploadDraining).toContain("upload window closes");
  });
});
