import { getServerOrigin } from "./server-url";

/** Only suggest a base URL safe to use with a bot bearer token. */
export function getBotApiBaseUrl(): string | null {
  let api: URL;
  try {
    api = new URL(getServerOrigin());
  } catch {
    return null;
  }

  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname);
  if (api.protocol !== "https:" && !(loopback && api.protocol === "http:")) return null;
  if (api.username || api.password || api.href !== api.origin + "/") return null;
  return api.origin + "/api/bots/v1";
}
