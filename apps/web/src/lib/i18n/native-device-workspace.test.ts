import { expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../preferences";
import { nativeDeviceWorkspaceCopy } from "./native-device-workspace";

it("has complete, localized browser setup, safety and verification guidance in every supported language", () => {
  const english = Object.values(nativeDeviceWorkspaceCopy("en"));
  for (const language of SUPPORTED_LANGUAGES) {
    const values = Object.values(nativeDeviceWorkspaceCopy(language));
    expect(values).toHaveLength(english.length);
    values.forEach((value,i) => {
      expect(value.trim()).not.toBe("");
      if(language!=="en")expect(value).not.toBe(english[i]);
    });
  }
});
