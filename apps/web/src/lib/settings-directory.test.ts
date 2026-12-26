import {describe,expect,it} from "vitest";
import {searchSettings,settingsDestinations,isSettingsAnchor,SETTINGS_SECTIONS} from "./settings-directory";
import {settingsWorkspaceCopy} from "./i18n/settings-workspace";
import {SUPPORTED_LANGUAGES} from "./preferences";

describe("settings directory",()=>{
  it("searches real translated labels and matches diacritics without network queries",()=>{
    expect(searchSettings("klucze dostepu","pl")[0]).toMatchObject({section:"account",anchor:"settings-account-passkeys"});
    expect(searchSettings("2FA","pl")[0]).toMatchObject({anchor:"settings-security-two-factor"});
    expect(searchSettings("NSFW","ja")[0]).toMatchObject({anchor:"settings-safety-content"});
    expect(searchSettings("OAuth","en")[0]).toMatchObject({anchor:"settings-account-developers"});
    expect(searchSettings("who can invite","en")[0]).toMatchObject({anchor:"settings-group-invite-preference"});
  });
  it("returns nothing for empty, whitespace, punctuation and unknown input",()=>{
    for(const input of ["","   ","!!!","unknown-nonsense-5741"])expect(searchSettings(input,"en")).toEqual([]);
  });
  it("allows only known section/target pairs and does not index optional OAuth panels",()=>{
    expect(isSettingsAnchor("account","settings-account-encrypted-files")).toBe(true);
    expect(isSettingsAnchor("profile","settings-account-encrypted-files")).toBe(false);
    expect(isSettingsAnchor("profile","settings-account-passkeys")).toBe(false);
    expect(isSettingsAnchor("account","bot-oauth-apps-title")).toBe(false);
    for(const language of SUPPORTED_LANGUAGES){
      const entries=settingsDestinations(language);
      expect(entries.filter(entry=>!entry.anchor).map(entry=>entry.section)).toEqual([...SETTINGS_SECTIONS]);
      expect(entries.every(entry=>!!entry.label && (!entry.anchor || isSettingsAnchor(entry.section,entry.anchor)))).toBe(true);
      expect(Object.values(settingsWorkspaceCopy(language).description).every(Boolean)).toBe(true);
    }
  });
});
