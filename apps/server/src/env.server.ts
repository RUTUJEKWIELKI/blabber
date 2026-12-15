import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ENV } from "./env";

if (process.env.VERCEL === "1") {
  // Vercel ships the runtime package without the Varlock CLI executable.
  const { internal } = await import("varlock");
  const schemaUrl = new URL("../varlock.env.schema", import.meta.url);
  if (!readFileSync(schemaUrl, "utf8").trim()) {
    throw new Error("The packaged Varlock schema is empty");
  }
  const schemaPath = fileURLToPath(schemaUrl);
  const graph = await internal.loadEnvGraph({ entryFilePaths: [schemaPath], skipCache: true });
  internal.checkForSchemaErrors(graph);
  await graph.resolveEnvValues();
  internal.checkForConfigErrors(graph);
  process.env.__VARLOCK_ENV = JSON.stringify(graph.getSerializedGraph());
  const { initVarlockRuntime } = await import("varlock/init");
  initVarlockRuntime();
} else {
  await import("varlock/auto-load");
}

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
