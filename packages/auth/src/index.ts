import type { Database } from "@blabber/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { multiSession, twoFactor } from "better-auth/plugins";

import { deliverAuthMail } from "./mailer";

export { deliverAuthMail, readSmtpConfig, sendMail } from "./mailer";
export type { SmtpConfig } from "./mailer";

/**
 * Auth configuration (Etap 5, docs/account.md). Everything beyond the
 * three required values is optional and env-driven: an OAuth provider is
 * registered only when both its id and secret are present, and auth mail
 * goes through SMTP only when SMTP_HOST + SMTP_FROM are set (otherwise
 * the link is logged server-side for local development — never silently
 * dropped, never reported as sent).
 */
export type AuthConfig = {
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  CORS_ORIGIN: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  APPLE_CLIENT_ID?: string;
  APPLE_CLIENT_SECRET?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SMTP_FROM?: string;
  SMTP_SECURE?: string;
};

export type AuthHooks = {
  /** Fired after a session row is created (login events, reactivation). */
  onSessionCreated?: (session: {
    userId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) => Promise<void>;
};

function resolveCookieAttributes(env: AuthConfig) {
  const baseUrl = new URL(env.BETTER_AUTH_URL);
  const corsOrigin = new URL(env.CORS_ORIGIN);
  const isHttps = baseUrl.protocol === "https:";
  const sameSite = baseUrl.hostname === corsOrigin.hostname ? "lax" : "none";

  return {
    sameSite,
    secure: isHttps || sameSite === "none",
    httpOnly: true,
  } as const;
}

function socialProviders(env: AuthConfig) {
  const providers: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    providers.google = { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET };
  }
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    providers.github = { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET };
  }
  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) {
    providers.apple = { clientId: env.APPLE_CLIENT_ID, clientSecret: env.APPLE_CLIENT_SECRET };
  }
  return providers;
}

export function createAuth(
  env: AuthConfig,
  database: Database,
  desktopOrigins: readonly string[] = [],
  hooks: AuthHooks = {},
) {
  const mailEnv = env as unknown as Record<string, string | undefined>;
  return betterAuth({
    database: prismaAdapter(database, {
      provider: "postgresql",
    }),
    trustedOrigins: [env.CORS_ORIGIN, ...desktopOrigins],
    socialProviders: socialProviders(env),
    emailAndPassword: {
      enabled: true,
      // Deliberately NOT required: existing accounts predate verification
      // and would be locked out. The settings banner + resend flow nudges
      // verification; flipping this is a product decision (docs/account.md).
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await deliverAuthMail(mailEnv, {
          to: user.email,
          subject: "Reset your incommon password",
          text: `Hi ${user.name},\n\nReset your password with this link (valid for 1 hour):\n${url}\n\nIf you did not ask for this, ignore this email.`,
        });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        await deliverAuthMail(mailEnv, {
          to: user.email,
          subject: "Verify your incommon email",
          text: `Hi ${user.name},\n\nVerify your email address with this link (valid for 1 hour):\n${url}\n\nIf you did not create an incommon account, ignore this email.`,
        });
      },
    },
    plugins: [
      // TOTP 2FA + backup codes, stored by the plugin (secret encrypted
      // with BETTER_AUTH_SECRET, backup codes hashed). Needs the
      // two_factor table + user.twoFactorEnabled (migration
      // 20261215060000_account). Passkeys are NOT in better-auth core
      // 1.7.30 — they live in the separate @better-auth/passkey package,
      // which is not installed; see docs/account.md.
      twoFactor({ issuer: "incommon" }),
      // Multi-account switching on one device (device sessions cookie).
      multiSession({ maximumSessions: 5 }),
    ],
    databaseHooks: {
      session: {
        create: {
          after: async (session) => {
            if (!hooks.onSessionCreated) return;
            try {
              await hooks.onSessionCreated({
                userId: session.userId,
                ipAddress: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
              });
            } catch (error) {
              // Login must never fail because bookkeeping did.
              console.error("[auth] onSessionCreated hook failed", error);
            }
          },
        },
      },
    },
    user: {
      additionalFields: {
        username: { type: "string", required: false, unique: true, input: true },
        dateOfBirth: { type: "date", required: false, input: true },
        gender: { type: "string", required: false, input: true },
        phoneNumber: { type: "string", required: false, input: true },
        country: { type: "string", required: false, input: true },
        city: { type: "string", required: false, input: true },
        website: { type: "string", required: false, input: true },
        bio: { type: "string", required: false, input: true },
      },
    },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    advanced: {
      defaultCookieAttributes: resolveCookieAttributes(env),
    },
  });
}

export type Session = ReturnType<typeof createAuth>["$Infer"]["Session"];
