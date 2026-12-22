import { bindIdentityVerificationGrant, checkIdentityRequest, identityPlugins } from "./identity-provider";
import type { Database } from "@blabber/db";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { passkey } from "@better-auth/passkey";
import { multiSession, twoFactor } from "better-auth/plugins";

import { isPasswordChangePath, revokeBotTokens } from "./bot-tokens";
import { violatesContentPolicy } from "./content-policy";
import { isPasswordCompromised } from "./hibp";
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
  INCOMMON_IDENTITY_ENABLED?: string;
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
  /**
   * Comma-separated reverse-proxy IPs / CIDR ranges (TRUSTED_PROXIES).
   * Better Auth walks X-Forwarded-For past these hops to find the
   * client IP for session tracking and its per-IP rate limiter. The
   * server resolves the client IP itself (socket peer + this list,
   * @blabber/api lib/client-ip) and rewrites the header to that single
   * address before delegating, because Better Auth cannot see the
   * socket and would trust a forged chain from a direct caller; this
   * list is the same declaration, kept here as defense in depth.
   * Unset = no proxy declared; the rewritten single value (the socket
   * peer) is still the client. See docs/production.md.
   */
  TRUSTED_PROXIES?: string;
  /**
   * Runtime environment; the per-IP auth rate limiter is enabled in
   * production only (Better Auth's own default), so dev/test sign-ins
   * are never throttled. Absent = Better Auth decides from its env.
   */
  NODE_ENV?: string;
  /**
   * Breached-password (HIBP k-anonymity) check on sign-up / change /
   * reset, "true" enables. The server passes it defaulting to true;
   * absent here means off so tests never call the network. See
   * src/hibp.ts for the fail-open rationale.
   */
  HIBP_CHECK_ENABLED?: string;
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
  /**
   * Shared storage for Better Auth's per-IP rate limiter
   * (rateLimit.customStorage). The server passes the Redis-backed
   * counter from @blabber/api so every instance enforces one budget;
   * without it Better Auth counts in per-instance memory.
   */
  rateLimitStorage?: {
    consume: (
      key: string,
      rule: { window: number; max: number },
    ) => Promise<{ allowed: boolean; retryAfter: number | null }>;
  };
  /** Test seam for the HIBP check; defaults to the real API call. */
  checkPasswordCompromised?: (password: string) => Promise<boolean>;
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
    // Per-IP auth limits (audit 2026-12-22 item 2). Better Auth's
    // built-in special rules (3 sign-ins / 10 s per IP) turn a shared
    // NAT address into a login DoS, so the sensitive paths get
    // explicit rules sized for shared addresses; the per-account
    // backoff and mail caps live in @blabber/api lib/auth-limits and
    // are enforced by the server auth route. The default rule only
    // bounds flooding (get-session is called on every page load).
    rateLimit: {
      enabled: env.NODE_ENV ? env.NODE_ENV === "production" : undefined,
      window: 60,
      max: 600,
      customStorage: hooks.rateLimitStorage,
      customRules: {
        "/sign-in/email": { window: 60, max: 30 },
        "/sign-in/social": { window: 60, max: 30 },
        "/sign-up/email": { window: 3600, max: 20 },
        "/request-password-reset": { window: 3600, max: 10 },
        "/forget-password": { window: 3600, max: 10 },
        "/send-verification-email": { window: 3600, max: 10 },
        "/change-password": { window: 60, max: 10 },
        "/change-email": { window: 3600, max: 10 },
        "/two-factor/*": { window: 60, max: 20 },
        "/passkey/*": { window: 60, max: 30 },
      },
    },
    socialProviders: socialProviders(env),
    emailAndPassword: {
      enabled: true,
      // Minimum 12 for new/changed passwords (audit item 2). Sign-in
      // does not enforce the minimum, so existing shorter passwords
      // keep working until their owners change them.
      minPasswordLength: 12,
      // Deliberately NOT required: existing accounts predate verification
      // and would be locked out. The settings banner + resend flow nudges
      // verification; flipping this is a product decision (docs/account.md).
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
      // Reset writes the credential through updateMany, which does
      // not carry the endpoint context into databaseHooks; this
      // callback is the reliable revocation point for resets.
      onPasswordReset: async ({ user }) => {
        await revokeBotTokens(database, user.id).catch((error) =>
          console.error("[auth] bot token revocation after password reset failed", error),
        );
      },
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
      ...(env.INCOMMON_IDENTITY_ENABLED === "true" ? identityPlugins(database,env) : []),
      // Passkeys (Beta 1): @better-auth/passkey, needs the passkey table
      // (migration 20261216100000_beta1_passkeys_soft_delete). RP from
      // BETTER_AUTH_URL, see passkeyRpConfig. 🔵 HTTPS (or localhost).
      passkey(passkeyRpConfig(env)),
      // Multi-account switching on one device (device sessions cookie).
      multiSession({ maximumSessions: 5 }),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (env.INCOMMON_IDENTITY_ENABLED === "true") await checkIdentityRequest(ctx,database,env);
        // Breached-password check wherever a password is set (never on
        // sign-in: an existing compromised password must still log in
        // so its owner can change it). Fail-open inside the checker.
        if (env.HIBP_CHECK_ENABLED === "true") {
          const candidate =
            ctx.path === "/sign-up/email" ? ctx.body?.password
            : ctx.path === "/change-password" || ctx.path === "/reset-password" ||
                ctx.path === "/set-password" ? ctx.body?.newPassword
            : undefined;
          if (typeof candidate === "string" && candidate.length > 0) {
            const check = hooks.checkPasswordCompromised ?? isPasswordCompromised;
            if (await check(candidate)) {
              throw new APIError("BAD_REQUEST", {
                code: "PASSWORD_COMPROMISED", message: "error.passwordCompromised",
              });
            }
          }
        }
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
      verification: {
        create: {
          before: async (record) => {
            if (env.INCOMMON_IDENTITY_ENABLED !== "true") return;
            const value = await bindIdentityVerificationGrant(database, record.value);
            if (value) return {data:{...record,value}};
          },
        },
      },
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
      account: {
        // Password change/reset/set revokes every bot credential the
        // user owns (src/bot-tokens.ts): a reset is the compromise
        // recovery path, so pre-reset tokens must not survive it.
        // Runs after the password write; a revocation failure is
        // logged loudly but cannot roll the password back.
        create: {
          after: async (account, ctx) => {
            if (account.providerId !== "credential" || !isPasswordChangePath(ctx?.path)) return;
            await revokeBotTokens(database, account.userId).catch((error) =>
              console.error("[auth] bot token revocation after password set failed", error),
            );
          },
        },
        update: {
          after: async (account, ctx) => {
            if (account.providerId !== "credential" || !isPasswordChangePath(ctx?.path)) return;
            await revokeBotTokens(database, account.userId).catch((error) =>
              console.error("[auth] bot token revocation after password change failed", error),
            );
          },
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
      ipAddress: {
        // Only the header the server itself rewrites to the resolved
        // client IP (see TRUSTED_PROXIES above); never a header a
        // client or an undeclared proxy can set directly.
        ipAddressHeaders: ["x-forwarded-for"],
        trustedProxies: (env.TRUSTED_PROXIES ?? "")
          .split(",").map((entry) => entry.trim()).filter(Boolean),
      },
    },
  });
}

export type Session = ReturnType<typeof createAuth>["$Infer"]["Session"];
