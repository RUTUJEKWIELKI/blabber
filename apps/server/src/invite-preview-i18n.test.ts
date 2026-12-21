import assert from "node:assert/strict";
import { test } from "node:test";

import { SUPPORTED_LANGUAGES, requestLanguage } from "./i18n";
import { invitePreviewLanguage, translateInvitePreview } from "./invite-preview-i18n";

test("invite preview supports all 26 web languages without expanding generic server i18n", () => {
  const webLocales = [
    "pl", "en", "de", "es", "fr", "uk", "it", "pt-BR", "nl", "cs", "sv", "tr", "ja", "ko",
    "id", "vi", "th", "hi", "ro", "el", "hu", "da", "fi", "nb", "zh-Hans", "zh-Hant",
  ];
  const keys = [
    "invitePreview.chatTitle", "invitePreview.chatDetail", "invitePreview.betaTitle", "invitePreview.betaDetail",
    "invitePreview.communityTitle", "invitePreview.communityDetail", "openIn",
  ] as const;
  assert.equal(SUPPORTED_LANGUAGES.length, 6);
  assert.equal(requestLanguage({ headers: { "accept-language": "ja, en;q=0.1" } }), "en");
  for (const locale of webLocales) {
    const actual = invitePreviewLanguage(locale);
    assert.equal(actual, locale);
    for (const key of keys) {
      const copy = translateInvitePreview(actual, key);
      assert.ok(copy.trim(), locale + " " + key);
      if (locale !== "en") assert.notEqual(copy, translateInvitePreview("en", key), locale + " " + key);
    }
  }
});

test("negotiates explicit language first and otherwise respects regional variants and weights", () => {
  assert.equal(invitePreviewLanguage("ko", "en"), "ko");
  assert.equal(invitePreviewLanguage(undefined, "de;q=0.1, pt-PT;q=0.7, ko;q=0"), "pt-BR");
  assert.equal(invitePreviewLanguage(undefined, ["es-MX;q=0.7", "vi;q=0.9"]), "vi");
  assert.equal(invitePreviewLanguage("invalid", "zh-TW, en;q=0.1"), "zh-Hant");
  assert.equal(invitePreviewLanguage("zh-Hans-HK"), "zh-Hans");
  assert.equal(invitePreviewLanguage("zh-Hant-CN"), "zh-Hant");
  assert.equal(invitePreviewLanguage("nb-NO"), "nb");
  assert.equal(invitePreviewLanguage(undefined, "qck;q=0.9, *;q=0.8, ja;q=0"), "en");
});
