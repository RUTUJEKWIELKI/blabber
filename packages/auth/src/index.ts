import type { Database } from "@blabber/db";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { passkey } from "@better-auth/passkey";
import { multiSession, twoFactor } from "better-auth/plugins";

import { violatesContentPolicy } from "./content-policy";
import { deliverAuthMail } from "./mailer";
import { sanitizeProfileFields } from "./profile-fields";
import { isReservedUsername, usernameSchema } from "./username";

export { sanitizeProfileFields } from "./profile-fields";

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    (error as { code?: unknown }).code === "P2002";
}

/**
 * The signup pre-check cannot close the race, and /update-user has no
 * pre-check at all: the unique index arbitrates, and a raw Prisma P2002
 * would surface as Better Auth's bare 500 instead of the documented 409.
 * Translate it at the adapter boundary — an APIError thrown here is
 * converted by the router exactly like one thrown from a hook. The lookup
 * disambiguates a username collision from an email one (P2002 meta.target
 * shape varies across Prisma versions); anything else rethrows untouched.
 */
export function guardUsernameConflicts(database: Database): Database {
  const guard = (write: (args: any) => Promise<unknown>) => async (args: any) => {
    try {
      return await write(args);
    } catch (error) {
      const username = args?.data?.username;
      if (!isUniqueViolation(error) || typeof username !== "string") throw error;
      const owner = await database.user.findUnique({
        where: { username }, select: { id: true },
      });
      const selfId = args?.where?.id ??
        args?.where?.AND?.find((part: any) => part?.id)?.id;
      if (owner && owner.id !== selfId) {
        throw new APIError("CONFLICT", {
          code: "USERNAME_TAKEN", message: "error.usernameTaken",
        });
      }
      throw error;
    }
  };
  const user = new Proxy(database.user, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      const bound = value.bind(target);
      return prop === "create" || prop === "update" || prop === "updateMany"
        ? guard(bound) : bound;
    },
  });
  return new Proxy(database, {
    get(target, prop) {
      if (prop === "user") return user;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as Database;
}

// Better Auth's signup/update and OAuth profile imports bypass tRPC.
function checkedProfile<T extends Record<string, unknown>>(input: T): T {
  const data = sanitizeProfileFields(input);
  if (violatesContentPolicy(data.name, data.username, data.image, data.website,
    data.bio, data.city, data.country)) {
    throw new APIError("BAD_REQUEST", { message: "error.contentPolicy" });
  }
  return data;
}

export { deliverAuthMail, readSmtpConfig, sendMail } from "./mailer";
export type { SmtpConfig } from "./mailer";

/**
 * Auth configuration (Etap 5, docs/account.md). Everything beyond the
 * three required values is optional and env-driven: an OAuth provider is
 * registered only when both its id and secret are present, and auth mail
 * goes through SMTP only when SMTP_HOST + SMTP_FROM are set (otherwise
 * a generic delivery warning is logged without the link or address).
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
  /** Optional passkey RP overrides (Beta 1, docs/beta1-notes.md). */
  PASSKEY_RP_ID?: string;
  PASSKEY_RP_NAME?: string;
};

export type AuthHooks = {
  /** Fired after a session row is created (login events, reactivation). */
  onSessionCreated?: (session: {
    userId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) => Promise<void>;
  /**
   * Fired before a user row is created (email signup AND first OAuth
   * sign-in). Throwing aborts registration — the closed-beta invite gate
   * (BETA_INVITE_ONLY) lives here, see apps/server/src/services.ts.
   */
  onUserCreateBefore?: (user: { email: string; name?: string }) => Promise<void>;
  /** Fired after a user row is created; failures are logged, never fatal. */
  onUserCreated?: (user: { id: string; email: string }) => Promise<void>;
  /**
   * RC1: queue transactional mail (verification/reset) for delivery by
   * the job worker with retry, instead of SMTP inside the request.
   * Return true when queued; false/throw falls back to direct delivery
   * so auth mail is never silently dropped (e.g. queue not migrated).
   */
  enqueueMail?: (mail: {
    to: string;
    subject: string;
    text: string;
    kind: "auth-verify" | "auth-reset";
  }) => Promise<boolean>;
};

/**
 * CORS_ORIGIN may hold several comma-separated web origins (the server
 * CORS layer accepts all of them). Every other consumer must parse the
 * list too: `new URL("https://a.example,https://b.example")` throws and
 * would take the whole server down at boot. The first entry is the
 * canonical web origin (cookie attributes, links in mail, embeds).
 * Entries are normalized to bare origins, so a trailing slash in env
 * cannot silently break origin matching.
 */
export function parseOrigins(value: string): string[] {
  const origins: string[] = [];
  for (const entry of value.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const origin = new URL(trimmed).origin;
    if (!origins.includes(origin)) origins.push(origin);
  }
  if (origins.length === 0) {
    throw new Error("CORS_ORIGIN must contain at least one origin");
  }
  return origins;
}

/**
 * Passkey relying-party config (Beta 1). rpID defaults to the hostname
 * of BETTER_AUTH_URL and both the API and web origins are accepted.
 * WebAuthn requires rpID to be a registrable suffix of the origin the
 * ceremony runs on (the web app): when the API lives on a different
 * host than the web app (api.example.com vs example.com), set
 * PASSKEY_RP_ID to the web host (or its parent domain). Passkeys also
 * require a secure context — HTTPS in production, localhost in dev;
 * on plain HTTP elsewhere the browser refuses and the UI reports it.
 */
export function passkeyRpConfig(env: AuthConfig): {
  rpID: string;
  rpName: string;
  origin: string[];
} {
  const baseUrl = new URL(env.BETTER_AUTH_URL);
  const origins = [...new Set([baseUrl.origin, ...parseOrigins(env.CORS_ORIGIN)])];
  return {
    rpID: env.PASSKEY_RP_ID?.trim() || baseUrl.hostname,
    rpName: env.PASSKEY_RP_NAME?.trim() || "incommon",
    origin: origins,
  };
}

function resolveCookieAttributes(env: AuthConfig) {
  const baseUrl = new URL(env.BETTER_AUTH_URL);
  const corsOrigin = new URL(parseOrigins(env.CORS_ORIGIN)[0]!); // parseOrigins guarantees non-empty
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
  const deliver = async (mail: {
    to: string;
    subject: string;
    text: string;
    kind: "auth-verify" | "auth-reset";
  }) => {
    if (hooks.enqueueMail) {
      try {
        if (await hooks.enqueueMail(mail)) return;
      } catch {
        // Queue errors may include the message payload or recovery URL.
        console.error("[auth] mail enqueue failed, sending directly");
      }
    }
    await deliverAuthMail(mailEnv, mail);
  };
  return betterAuth({
    database: prismaAdapter(guardUsernameConflicts(database), {
      provider: "postgresql",
    }),
    trustedOrigins: [...parseOrigins(env.CORS_ORIGIN), ...desktopOrigins],
    socialProviders: socialProviders(env),
    emailAndPassword: {
      enabled: true,
      // Deliberately NOT required: existing accounts predate verification
      // and would be locked out. The settings banner + resend flow nudges
      // verification; flipping this is a product decision (docs/account.md).
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        await deliver({
          kind: "auth-reset",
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
        await deliver({
          kind: "auth-verify",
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
      // 20261215060000_account).
      twoFactor({ issuer: "incommon" }),
      // Passkeys (Beta 1): @better-auth/passkey, needs the passkey table
      // (migration 20261216100000_beta1_passkeys_soft_delete). RP from
      // BETTER_AUTH_URL, see passkeyRpConfig. 🔵 HTTPS (or localhost).
      passkey(passkeyRpConfig(env)),
      // Multi-account switching on one device (device sessions cookie).
      multiSession({ maximumSessions: 5 }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Use the canonical Better Auth endpoint, for HTTP and auth.api calls alike.
        // Do not make an additionalField globally required: OAuth providers may
        // supply no handle, and changing a password must still work for legacy users.
        if (ctx.path !== "/sign-up/email" &&
          !(ctx.path === "/update-user" && Object.hasOwn(ctx.body ?? {}, "username"))) return;
        const handle = usernameSchema.safeParse(ctx.body?.username);
        if (!handle.success) {
          throw new APIError("BAD_REQUEST", {
            code: "INVALID_USERNAME", message: handle.error.issues[0]?.message ?? "validation.usernameChars",
          });
        }
        if (isReservedUsername(handle.data)) {
          // A legacy account that already owns the reserved handle may
          // re-submit it unchanged on /update-user; claiming or renaming
          // into one is refused. The owner lookup distinguishes the two
          // only together with the session, so without a session user id
          // the safe answer is refusal.
          // The global before-hook runs ahead of the endpoint's session
          // middleware, so resolve the session explicitly here.
          const session = ctx.path === "/update-user"
            ? await getSessionFromCtx(ctx).catch(() => null) : null;
          const sessionUserId = session?.user?.id;
          const owner = ctx.path === "/update-user" && sessionUserId
            ? await database.user.findUnique({
                where: { username: handle.data }, select: { id: true },
              })
            : null;
          if (!owner || owner.id !== sessionUserId) {
            throw new APIError("CONFLICT", {
              code: "USERNAME_RESERVED", message: "error.usernameReserved",
            });
          }
        }
        return { context: { body: { ...ctx.body, username: handle.data } } };
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user, ctx) => {
            // Deliberately NOT caught: throwing here is the registration
            // gate (closed beta). Existing accounts never hit this hook.
            await hooks.onUserCreateBefore?.({ email: user.email, name: user.name });
            const data = checkedProfile(user);
            if (ctx?.path === "/sign-up/email" && typeof data.username === "string") {
              // This provides a useful error in the common case; PostgreSQL's
              // unique constraint still enforces the claim across concurrent workers.
              const taken = await database.user.findUnique({
                where: { username: data.username }, select: { id: true },
              });
              if (taken) throw new APIError("CONFLICT", {
                code: "USERNAME_TAKEN", message: "error.usernameTaken",
              });
            }
            return { data };
          },
          after: async (user) => {
            if (!hooks.onUserCreated) return;
            try {
              await hooks.onUserCreated({ id: user.id, email: user.email });
            } catch (error) {
              console.error("[auth] onUserCreated hook failed", error);
            }
          },
        },
        update: {
          // update-user accepts the same additionalFields as sign-up;
          // apply the same limits so it cannot bypass profile rules.
          before: async (user) => ({ data: checkedProfile(user) }),
        },
      },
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
        isBusiness: { type: "boolean", required: false, defaultValue: false, input: true },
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
