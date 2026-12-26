import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ENV } from "./env";
import { createPrismaClient } from "@blabber/db";
import { nativeMlsPreviewConfiguration, verifyNativeMlsPreviewAdmission } from "./native-mls-preview";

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
// Runtime config is read after Varlock resolves it. The preview marker and
// actual database/role must be proven before exposing an origin or mounting
// the shared app/auth stack. Reuse this exact verified database connection.
const previewEnv = { ...process.env, BETTER_AUTH_URL: ENV.BETTER_AUTH_URL,
  CORS_ORIGIN: ENV.CORS_ORIGIN, POLAR_SUCCESS_URL: ENV.POLAR_SUCCESS_URL,
  DATABASE_URL: ENV.DATABASE_URL, BETTER_AUTH_SECRET: ENV.BETTER_AUTH_SECRET,
  POLAR_ACCESS_TOKEN: ENV.POLAR_ACCESS_TOKEN };
const preview = nativeMlsPreviewConfiguration(previewEnv);
export const nativeMlsPreviewDatabase = preview ? createPrismaClient({ DATABASE_URL: preview.databaseUrl }) : undefined;
export const nativeMlsPreviewAdmission = preview && nativeMlsPreviewDatabase
  ? await verifyNativeMlsPreviewAdmission(preview, nativeMlsPreviewDatabase) : undefined;
export const nativeMlsPreviewAuthSecret = preview?.authSecret;

const apexOrigin = "https://incommon.rocks";
const productionOrigin = "https://www.incommon.rocks";

function canonicalizeOrigin(origin: string): string {
  return process.env.VERCEL_ENV === "production" && origin.replace(/\/$/, "") === apexOrigin
    ? productionOrigin
    : origin;
}

export const authOrigin = nativeMlsPreviewAdmission?.origin ?? canonicalizeOrigin(ENV.BETTER_AUTH_URL);
export const webOrigins = nativeMlsPreviewAdmission?.origin ?? ENV.CORS_ORIGIN.split(",")
  .map((origin) => canonicalizeOrigin(origin.trim()))
  .join(",");
