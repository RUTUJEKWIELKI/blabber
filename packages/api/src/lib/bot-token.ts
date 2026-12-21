import { createHash, randomBytes } from "node:crypto";

type Kind = "post" | "direct";
const prefixes = { post: "ibot_", direct: "ibdm_" } as const;
const authorization = {
  post: /^Bearer (ibot_(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{64}))$/i,
  direct: /^Bearer (ibdm_(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9_-]{64}))$/i,
} as const;

// Update every reader before enabling issuance: old SDKs accept only the
// 43-character form. The switch affects issuance, never authentication.
export function issueBotToken(kind: Kind): string {
  const size = process.env.BOT_EXTENDED_TOKENS_ENABLED === "true" ? 48 : 32;
  return prefixes[kind] + randomBytes(size).toString("base64url");
}

export function bareBotToken(kind: Kind, header: string | undefined) {
  return authorization[kind].exec(header ?? "")?.[1] ?? null;
}

export function hashBotToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
