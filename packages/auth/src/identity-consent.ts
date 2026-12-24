import { createHash, randomBytes } from "node:crypto";
import type { Database } from "@blabber/db";

type Store = Pick<Database, "verification">;
const purpose = "incommon:oidc:consent-review:v1";
const lifetimeMs = 5 * 60_000;
const format = /^[A-Za-z0-9_-]{43}$/;

// Only the fresh 256-bit capability is fingerprinted for its database lookup.
// No login credential or authorization request is hashed. The underlying
// provider still verifies its signed request and expiration on both endpoints.
const lookup = (ticket: string) => purpose + ":" + createHash("sha256").update(ticket, "ascii").digest("hex");

export async function issueIdentityConsentTicket(db: Store, sessionId: string, signedQuery: string) {
  const ticket = randomBytes(32).toString("base64url");
  const now = new Date();
  // This indexed namespace is disjoint from password resets, email and codes.
  await db.verification.deleteMany({where:{identifier:purpose,expiresAt:{lte:now}}});
  await db.verification.create({data:{
    id:lookup(ticket), identifier:purpose, value:JSON.stringify([sessionId, signedQuery]),
    expiresAt:new Date(now.getTime() + lifetimeMs),
  }, select:{id:true}});
  return ticket;
}

export async function consumeIdentityConsentTicket(db: Store, sessionId: string, signedQuery: string, candidate: unknown) {
  if (typeof candidate !== "string" || !format.test(candidate)) return false;
  // A single conditional DELETE makes decisions one-time across all instances.
  // Non-matching requests cannot consume another session's pending decision.
  const result = await db.verification.deleteMany({where:{
    id:lookup(candidate), identifier:purpose, value:JSON.stringify([sessionId, signedQuery]),
    expiresAt:{gt:new Date()},
  }});
  return result.count === 1;
}
