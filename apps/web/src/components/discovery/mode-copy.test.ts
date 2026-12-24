import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES, translate } from "@/lib/i18n";
import { modeLabel, type ModeLabel } from "@/lib/i18n/discovery-desk";

describe("localized discovery workspace controls", () => {
  it("uses the complete dictionaries or explicit labels for each public-entry locale", () => {
    const keys: ModeLabel[] = ["social.friendsTitle","social.birthdays","social.friendLists","unique.askInbox","unique.askSomeone","unique.askSent","extras.cgPeople","extras.cgGroups","extras.cgEvents","extras.cgDiscussions","unique.goalsTitle","chat.today","unique.dailyArchive","unique.dailyPropose"];
    for (const locale of SUPPORTED_LANGUAGES) {
      for (const key of keys) {
        const label = modeLabel(locale, key, (k) => translate(locale, k));
        expect(label.trim()).not.toBe("");
        expect(label).not.toBe(key);
      }
    }
    expect(modeLabel("fi", "unique.askSomeone", () => "fallback")).toBe("Esitä kysymys");
    expect(modeLabel("ja", "unique.dailyArchive", () => "fallback")).toBe("アーカイブ");
  });
});
