import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeEncryptionMonitoringCopy } from "./native-encryption-monitoring";

describe("private encryption monitoring localization", () => {
  it("includes all 26 languages with the same nonempty warning keys", () => {
    const expected = Object.keys(nativeEncryptionMonitoringCopy("en").warnings);
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for (const language of SUPPORTED_LANGUAGES) {
      const { warnings, ...labels } = nativeEncryptionMonitoringCopy(language);
      expect(Object.keys(warnings)).toEqual(expected);
      for (const label of [...Object.values(labels), ...Object.values(warnings)]) expect(label.trim().length).toBeGreaterThan(0);
      if (language !== "en") expect(labels.title).not.toEqual(nativeEncryptionMonitoringCopy("en").title);
    }
  });
});
