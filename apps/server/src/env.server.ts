import "varlock/auto-load";
import { ENV } from "./env";

export { ENV };

const apexOrigin = "https://incommon.rocks";
const productionOrigin = "https://www.incommon.rocks";

function canonicalizeOrigin(origin: string): string {
  return process.env.VERCEL_ENV === "production" && origin.replace(/\/$/, "") === apexOrigin
    ? productionOrigin
    : origin;
}

export const authOrigin = canonicalizeOrigin(ENV.BETTER_AUTH_URL);
export const webOrigins = ENV.CORS_ORIGIN.split(",")
  .map((origin) => canonicalizeOrigin(origin.trim()))
  .join(",");
