import { passkeyClient } from "@better-auth/passkey/client";
import { inferAdditionalFields, multiSessionClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { ENV } from "../env";

function getServerUrl(url: string) {
  const processEnv = typeof process === "undefined" ? undefined : process.env;
  if (typeof window === "undefined" && processEnv?.SERVER_URL) {
    return processEnv.SERVER_URL.endsWith("/")
      ? processEnv.SERVER_URL.slice(0, -1)
      : processEnv.SERVER_URL;
  }

  return url.endsWith("/") ? url.slice(0, -1) : url;
}

export const authClient = createAuthClient({
  baseURL: new URL("/api/auth", getServerUrl(ENV.VITE_SERVER_URL)).toString(),
  plugins: [
    // Beta 1: passkeys (@better-auth/passkey). twoFactor/multiSession
    // client plugins were missing, so the settings UI calls through
    // `as any` had no actions behind them; register all three.
    passkeyClient(),
    twoFactorClient(),
    multiSessionClient(),
    inferAdditionalFields({
      user: {
        username: { type: "string", required: false },
        dateOfBirth: { type: "date", required: false },
        gender: { type: "string", required: false },
        phoneNumber: { type: "string", required: false },
        country: { type: "string", required: false },
        city: { type: "string", required: false },
        website: { type: "string", required: false },
        bio: { type: "string", required: false },
      },
    }),
  ],
});
