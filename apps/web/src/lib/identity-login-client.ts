import { oauthProviderClient } from "@better-auth/oauth-provider/client";

// Only the dedicated identity screen may forward a signed request through
// sign-in, its second factor or its passkey ceremony. No provider admin client
// or additional caller actions are needed in the web bundle.
export function incommonIdentityLoginClient() {
  const identity = oauthProviderClient();
  return {
    id: identity.id,
    version: identity.version,
    fetchPlugins: identity.fetchPlugins.map((plugin): typeof plugin => ({
      ...plugin,
      hooks: { async onRequest(ctx) {
        if (typeof window === "undefined" || window.location.pathname.replace(/\/$/, "") !== "/identity/login") return;
        const path = new URL(ctx.url.toString(), window.location.origin).pathname;
        if (/^\/api\/auth\/(?:sign-in\/(?:email|social)|two-factor\/verify-(?:totp|backup-code)|passkey\/verify-authentication)$/.test(path)) {
          await plugin.hooks.onRequest(ctx);
        }
      } },
    })),
  };
}
