import z from "zod";

// Match the provider client's documented signed-query envelope. Verification
// happens on the server. Nothing from this URL is suitable for the consent UI.
export function signedRequest(search: string): string | null {
  if (search.length > 16384) return null;
  const params = new URLSearchParams(search);
  const keys = new Set(params.getAll("ba_param"));
  if (params.getAll("sig").length !== 1 || !params.get("sig") || !keys.size) return null;
  const signed = new URLSearchParams();
  params.forEach((value, key) => {
    if (key === "sig" || key === "ba_param" || keys.has(key)) signed.append(key, value);
  });
  const result = signed.toString();
  return result.length <= 8192 ? result : null;
}

function allowedCallback(url: URL) {
  return !url.username && !url.password && !url.hash &&
    (url.protocol === "https:" || url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
}

export const requestSummary = z.object({
  clientId: z.string().min(1), name: z.string().min(1),
  redirectUri: z.url().refine((value) => { const url = new URL(value); return allowedCallback(url) && !url.search; }),
  scopes: z.array(z.enum(["openid", "profile"])).refine((values) => values.includes("openid") && new Set(values).size === values.length),
});
export const consentSummary = requestSummary.extend({
  account: z.object({ id: z.string().min(1), name: z.string().min(1) }),
  consentTicket: z.string().min(1),
});

export function consentDestination(result: unknown, registered: string): string | null {
  const data = z.object({ redirect: z.literal(true), url: z.string() }).safeParse(result);
  if (!data.success) return null;
  try {
    const destination = new URL(data.data.url);
    const callback = new URL(registered);
    return allowedCallback(destination) && allowedCallback(callback) && !callback.search &&
      destination.origin === callback.origin && destination.pathname === callback.pathname
      ? destination.href : null;
  } catch { return null; }
}
