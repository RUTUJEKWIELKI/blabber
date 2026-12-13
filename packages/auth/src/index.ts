import type { Database } from "@blabber/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";

export type AuthConfig = {
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  CORS_ORIGIN: string;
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

export function createAuth(
  env: AuthConfig,
  database: Database,
  desktopOrigins: readonly string[] = [],
) {
  return betterAuth({
    database: prismaAdapter(database, {
      provider: "postgresql",
    }),
    trustedOrigins: [env.CORS_ORIGIN, ...desktopOrigins],
    emailAndPassword: { enabled: true },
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
