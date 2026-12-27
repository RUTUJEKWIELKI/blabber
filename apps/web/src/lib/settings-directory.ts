import { translate, type MessageKey } from "@/lib/i18n";
import { warningLabels } from "@/lib/i18n/content-warnings";
import { groupInvitePreferenceLabels } from "@/lib/i18n/group-invite-preference";
import { settingsWorkspaceCopy } from "@/lib/i18n/settings-workspace";
import { nativeDevicePath, nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { productionFilePreferenceEnabled } from "@/lib/e2ee/native-production-group-admission";
import { groupReleaseCopy } from "@/lib/i18n/native-group-release";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeDeviceWorkspaceCopy } from "@/lib/i18n/native-device-workspace";
import { privateSetupCopy } from "@/lib/i18n/private-messaging-setup";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import type { LanguagePreference } from "@/lib/preferences";

export const SETTINGS_SECTIONS = ["profile", "appearance", "discovery", "safety", "account", "activity"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export const SETTINGS_SECTION_LABELS = {
  profile:"nav.profile", appearance:"settingsPage.appearance", discovery:"extras.discoverSettingsTitle",
  safety:"settings.safetyTitle", account:"settings.accountTitle", activity:"service.activity",
} as const satisfies Record<SettingsSection,MessageKey>;

// This is an allowlist of real, existing destinations. It contains no user data
// and performs no network search. Keep links valid when adding/moving controls.
const destinations = [
  ["profile","settings-name","common.name"], ["profile","settings-username","common.username"],
  ["profile","settings-bio","common.bio"], ["profile","settings-website","common.website"],
  ["profile","settings-country","common.country"], ["profile","settings-city","common.city"],
  ["profile","settings-gender","common.gender"], ["profile","settings-dateOfBirth","common.dateOfBirth"],
  ["profile","settings-profile-extras","settings.extrasTitle"], ["profile","settings-profile-links","settings.profileLinks"],
  ["profile","settings-profile-domain","social.domainTitle"],
  ["appearance","theme-title","wallpaper.theme"], ["appearance","accent-title","settings.accent"],
  ["appearance","feed-density-title","settingsPage.feedDensity"], ["appearance","accessibility-title","settings.a11yTitle"],
  ["appearance","appearance-text-size","settings.textSize"], ["appearance","appearance-contrast","settings.contrast"],
  ["appearance","appearance-language","settings.language"], ["appearance","appearance-post-time","settings.postTime"],
  ["appearance","reduced-motion","settings.reduceMotion"], ["appearance","notification-sound","settings.notificationSound"],
  ["appearance","wallpaper-title","wallpaper.title"], ["appearance","appearance-personalize","beta5.navPersonalize"],
  ["appearance","appearance-personalize","beta5.persTheme"], ["appearance","appearance-personalize","beta5.persAutoTheme"],
  ["appearance","appearance-personalize","beta5.persSidebar"], ["appearance","appearance-personalize","beta5.persDefaultPage"],
  ["appearance","appearance-personalize","beta5.persShortcuts"], ["appearance","appearance-personalize","beta5.persExport"],
  ["appearance","appearance-personalize","beta5.persImport"],
  ["discovery","settings-discover-interests","extras.interestsTitle"], ["discovery","settings-discover-region","extras.localRegionLabel"],
  ["discovery","settings-discover-music","extras.musicStatusLabel"], ["discovery","quiet-mode","unique.quietTitle"],
  ["safety","settings-safety-requests","settings.followRequests"], ["safety","settings-safety-words","settings.mutedWords"],
  ["safety","settings-safety-muted","settings.mutedPeople"], ["safety","settings-safety-blocked","settings.blockedPeople"],
  ["account","settings-account-security","account.title"], ["account","settings-security-email","account.emailTitle"],
  ["account","settings-account-password","settings.changePassword"], ["account","settings-security-two-factor","account.twoFactorTitle"],
  ["account","settings-account-passkeys","beta1.passkeyTitle"], ["account","settings-account-sessions","account.sessionsTitle"],
  ["account","settings-security-switcher","account.multiTitle"], ["account","settings-security-privacy","account.privacyTitle"],
  ["account","settings-security-privacy","account.privateAccount"], ["account","settings-security-privacy","account.chatWhoCanMessage"],
  ["account","settings-security-privacy","account.chatWhoCanCall"], ["account","settings-security-privacy","account.chatReadReceipts"],
  ["account","settings-security-privacy","account.chatShowActivity"],
  ["account","settings-security-step-up","stepUp.confirmIdentity"], ["account","settings-account-export","settings.exportTitle"],
  ["account","settings-account-bots","botTokens.title"], ["account","settings-account-developers","nav.developers"],
  ["account","settings-account-trash","beta1.trashTitle"], ["account","settings-security-danger","account.dangerTitle"],
  ["activity","settings-stats-history","post.history"],
] as const satisfies readonly (readonly [SettingsSection,string,MessageKey])[];

export type SettingsDestination = {section:SettingsSection;anchor?:string;documentHref?:string;label:string;terms:string};
function fold(value:string){
  return value.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replaceAll("ł","l").replaceAll("ß","ss").replace(/[^\p{L}\p{N}]+/gu," ").trim();
}
export function settingsDestinations(language:LanguagePreference):SettingsDestination[]{
  const description=settingsWorkspaceCopy(language).description;
  const category=SETTINGS_SECTIONS.map(section=>({section,label:translate(language,SETTINGS_SECTION_LABELS[section]),terms:[description[section],settingsWorkspaceCopy("en").description[section],translate("en",SETTINGS_SECTION_LABELS[section])].join(" ")}));
  const aliases:Record<string,readonly string[]>={"settings-security-two-factor":["2FA","MFA","TOTP"], "settings-account-passkeys":["WebAuthn"], "settings-account-developers":["OAuth","API","SDK"], "theme-title":["light","dark","system","mode"], "appearance-language":["locale","i18n"], "settings-account-export":["download","data","JSON"], "settings-account-sessions":["devices","sessions"]};
  const controls=destinations.map(([section,anchor,key])=>({section,anchor,label:translate(language,key),terms:[translate("en",key),...(aliases[anchor]??[])].join(" ")}));
  const encryption=nativeProductionDmEnabled()?[{section:"account" as const,anchor:"settings-account-e2ee",documentHref:nativeDevicePath,label:nativeDeviceWorkspaceCopy(language).title,terms:["E2EE",secureRecoveryCopy(language).title,secureRecoveryCopy("en").title,nativeRequiredCopy(language).deviceTitle,nativeRequiredCopy("en").deviceTitle,nativeDmAccountCopy(language).title,nativeDmAccountCopy("en").title,nativeDmAccountCopy("en").setup,nativeDmAccountCopy(language).manage,privateSetupCopy(language).title,privateSetupCopy(language).check].join(" ")}]:[];
  const encryptedFiles=productionFilePreferenceEnabled()?[{section:"account" as const,anchor:"settings-account-encrypted-files",label:groupReleaseCopy(language).files,terms:["E2EE",groupReleaseCopy("en").files,groupReleaseCopy(language).allowFiles].join(" ")}]:[];
  return [...category,...controls,...encryption,...encryptedFiles,{section:"safety",anchor:"settings-safety-content",label:warningLabels(language).title,terms:warningLabels("en").title+" NSFW"},
    {section:"account",anchor:"settings-group-invite-preference",label:groupInvitePreferenceLabels(language).title,terms:groupInvitePreferenceLabels("en").title}];
}
export function searchSettings(query:string,language:LanguagePreference):SettingsDestination[]{
  const phrase=fold(query);
  if(!phrase)return [];
  const words=phrase.split(/\s+/);
  return settingsDestinations(language).flatMap((entry,index)=>{
    const title=fold(entry.label),haystack=fold(`${entry.label} ${entry.terms}`);
    if(!words.every(word=>haystack.includes(word)))return [];
    const score=title===phrase?100:title.startsWith(phrase)?70:title.includes(phrase)?50:words.every(word=>title.includes(word))?40:20;
    return [{entry,index,score}];
  }).sort((a,b)=>b.score-a.score||a.index-b.index).map(({entry})=>entry);
}
export function isSettingsAnchor(section:SettingsSection,anchor:string){
  return destinations.some(([id,target])=>id===section&&target===anchor)||section==="safety"&&anchor==="settings-safety-content"||section==="account"&&(anchor==="settings-group-invite-preference"||anchor==="settings-account-e2ee"||anchor==="settings-account-encrypted-files");
}
