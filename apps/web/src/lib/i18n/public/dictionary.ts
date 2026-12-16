import type { MessageKey } from "../en";

// Public-entry locales cover complete landing, auth and registration flows,
// plus the shared controls, errors and settings used to switch languages.
type EntryKey =
  | Extract<MessageKey,
      | `landing.${string}` | `auth.${string}` | `kind.${string}`
      | `validation.${string}` | `meta.${string}` | `account.oauth${string}`
      | `beta7.invite${string}` | `beta7.landing${string}` | `beta7.waitlist${string}`
    >
  | "account.backupCodesTitle"
  | "account.forgotPassword"
  | "account.twoFactorCode"
  | "account.twoFactorVerifyBody"
  | "account.twoFactorVerifyTitle"
  | "account.useBackupCode"
  | "account.useTotpCode"
  | "account.verify"
  | "beta1.passkeySignIn"
  | "beta7.checkAccess"
  | "beta7.haveInvite"
  | "beta7.navChangelog"
  | "beta7.navHelp"
  | "common.bio"
  | "common.city"
  | "common.country"
  | "common.dateOfBirth"
  | "common.email"
  | "common.gender"
  | "common.hidePassword"
  | "common.loading"
  | "common.name"
  | "common.optional"
  | "common.password"
  | "common.phoneNumber"
  | "common.showPassword"
  | "common.themeDark"
  | "common.themeLight"
  | "common.themeSystem"
  | "common.themeToggle"
  | "common.tryAgain"
  | "common.username"
  | "common.website"
  | "error.authRequired"
  | "error.emailRegistered"
  | "error.generic"
  | "error.invalidCredentials"
  | "error.usernameTaken"
  | "nav.homeShort"
  | "nav.settings"
  | "nav.skipToContent"
  | "settings.a11yBody"
  | "settings.a11yTitle"
  | "settings.language"
  | "title.createAccount"
  | "title.signIn";

export type EntryDictionary = Pick<Record<MessageKey, string>, EntryKey>;
