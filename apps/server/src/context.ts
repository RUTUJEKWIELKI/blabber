import { parseOrigins } from "@blabber/auth";
import { nativeMlsDevicePilotOrigin } from "./native-mls-device";
import { nativeMlsPreviewBirthCapability } from "./native-mls-preview";
import { nativeMlsRequiredPilotEnabled, nativeMlsWide16RequestCapabilities } from "./native-mls-dm-v3";
import { webOrigins, nativeMlsPreviewAdmission } from "./env.server";
import type { Context as ApiContext } from "@blabber/api/context";
import { resolveClientIp } from "@blabber/api/lib/client-ip";
import type { CreateFastifyContextOptions } from "@trpc/server/adapters/fastify";
import { fromNodeHeaders } from "better-auth/node";

import { auth, db, proxyTrust } from "./services";

// Only advertise server support that this auth instance actually registered.
// The device must separately support WebAuthn and the configured RP origin.
const authCapabilities = Object.freeze({
  passkeys: typeof auth.api.generatePasskeyRegistrationOptions === "function" &&
    typeof auth.api.generatePasskeyAuthenticationOptions === "function",
});

export async function createContext({ req }: CreateFastifyContextOptions): Promise<ApiContext> {
  const headers = fromNodeHeaders(req.headers);
  const session = await auth.api.getSession({ headers });
  const nativeOrigin = nativeMlsDevicePilotOrigin(process.env, parseOrigins(webOrigins), nativeMlsPreviewAdmission);
  const wide = nativeMlsWide16RequestCapabilities(process.env, nativeOrigin, {
    authenticated: Boolean(session?.user?.id), method: req.method, origin: req.headers.origin, fetchSite: req.headers["sec-fetch-site"],
  });
  const required = Boolean(nativeOrigin && req.headers.origin === nativeOrigin && nativeMlsRequiredPilotEnabled(process.env, nativeOrigin, nativeMlsPreviewAdmission));
  const previewBirth = nativeMlsPreviewBirthCapability(process.env, nativeMlsPreviewAdmission, {
    authenticated: Boolean(session?.user?.id), method: req.method, origin: req.headers.origin, requiredEnabled: required,
  });
  return {
    db,
    session,
    authCapabilities,
    nativeWide16: wide.write,
    nativeWide16ReadHint: wide.read,
    nativePrivateChatRequired: required,
    nativePreviewPrivateChatRequired: previewBirth,
    // Same resolver as Fastify trustProxy and the auth route header
    // rewrite, so tRPC rate limits, Better Auth and req.ip consumers
    // all key on one client identity (lib/client-ip).
    ip: resolveClientIp({
      remoteAddress: req.raw.socket.remoteAddress,
      forwardedFor: req.headers["x-forwarded-for"],
      trust: proxyTrust,
    }),
    // Step-up proof verification (lib/step-up): Better Auth checks the
    // password / TOTP / backup code against this request's session.
    // Any auth error (wrong proof, lockout, no such factor) is a
    // failed confirmation, never a 500.
    stepUp: {
      verify: async (method, secret) => {
        try {
          if (method === "password") {
            const result = await auth.api.verifyPassword({
              body: { password: secret },
              headers,
            });
            return Boolean((result as { status?: boolean })?.status);
          }
          if (method === "totp") {
            await auth.api.verifyTOTP({ body: { code: secret }, headers });
            return true;
          }
          await auth.api.verifyBackupCode({ body: { code: secret }, headers });
          return true;
        } catch {
          return false;
        }
      },
    },
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;
