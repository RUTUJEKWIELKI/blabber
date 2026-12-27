import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { t } from "../index";
import { monitoringRouter } from "./monitoring";
import { recordNativeEncryptionRuntime } from "../lib/native-encryption-health";

/**
 * Regression (2026-12-14): monitoring.overview answered 503 repeatedly
 * in the admin panel. Two halves: maintenance mode allowlisted only
 * "admin.*" (covered in lib/admin.test.ts), and the overview itself
 * must report missing/dead optional services in the payload (200,
 * degraded/not-configured) instead of failing. Authorization failures
 * remain real errors.
 */

const OPTIONAL_ENV = [
  "REDIS_URL",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_FROM",
  "LIVEKIT_URL",
  "LIVEKIT_WS_URL",
  "LIVEKIT_API_KEY",
  "LIVEKIT_API_SECRET",
  "S3_BUCKET",
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_PUBLIC_URL",
  "S3_UPLOADS_ENABLED",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_REGION",
  "BACKUP_DIR",
  "DEPLOY_HISTORY_FILE",
] as const;

async function withoutOptionalEnv<T>(run: () => Promise<T>): Promise<T> {
  const saved = new Map(OPTIONAL_ENV.map((key) => [key, process.env[key]]));
  for (const key of OPTIONAL_ENV) delete process.env[key];
  try {
    return await run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const boom = async () => {
  throw new Error("table does not exist");
};

function dbFor(role: string) {
  return {
    user: {
      findUnique: async ({ select }: any) =>
        select?.role
          ? { id: "admin-1", email: "admin@example.test", role, twoFactorEnabled: true }
          : { suspendedUntil: null },
      aggregate: boom,
    },
    // Optional/best-effort aggregates all fail (pre-migration tables).
    post: { count: boom },
    message: { count: boom },
    story: { count: boom },
    job: { groupBy: boom, findMany: boom, findFirst: boom },
    errorLog: { count: boom, groupBy: boom, findMany: boom },
    session: { count: boom, groupBy: boom },
    $queryRaw: async (strings: TemplateStringsArray) => {
      if (strings.join(" ").includes("_prisma_migrations")) {
        throw new Error("relation does not exist");
      }
      return [{ "?column?": 1 }];
    },
  };
}

function caller(role: string): any {
  return t.createCallerFactory(monitoringRouter)({
    db: dbFor(role),
    session: { user: { username: "fixture_user", id: "admin-1" } },
  } as never);
}

describe("monitoring.overview degradation", () => {
  test("no optional services configured: resolves with not-configured, not an error", async () => {
    const data: any = await withoutOptionalEnv(() => caller("admin").overview());
    const byId = Object.fromEntries(data.services.map((s: any) => [s.id, s.status]));
    assert.equal(byId.database, "ok");
    assert.equal(byId.redis, "not-configured");
    assert.equal(byId.storage, "not-configured");
    assert.equal(byId.smtp, "not-configured");
    assert.equal(byId.livekit, "not-configured");
    assert.equal(data.overall, "ok");
    // Failing optional aggregates degrade per section.
    assert.equal(data.jobs.available, false);
    assert.equal(data.errors.available, false);
    assert.equal(data.migrations.available, false);
    assert.equal(data.realtime.available, false);
    assert.equal(data.storage.mediaObjects, 0);
    assert.equal(data.storage.s3.configured, false);
    assert.equal(data.backups.configured, false);
    assert.equal(data.deploys.configured, false);
    assert.deepEqual(data.encryption, { available: false, warnings: ["unavailable"] });
  });

  test("staff-only encryption diagnostic is aggregate and warns about a missing route", async () => {
    recordNativeEncryptionRuntime({ dm: true, group: false, files: false });
    const db = dbFor("admin");
    const original = db.$queryRaw;
    db.$queryRaw = async (strings: TemplateStringsArray) => strings.join(" ").includes("native_mls_private_sending_policy")
      ? [{ required: true, dmAdmission: true, groupAdmission: true, rooms: 2, awaitingCutover: 2, oversizedGroups: 0,
        expiredSetup: 0, nearCapacity: 0, terminalCapacity: 0, consentWithoutDevice: 0, ignoredSecret: "must not return" }] as never
      : original(strings);
    const api = t.createCallerFactory(monitoringRouter)({ db, session: { user: { username: "fixture_user", id: "admin-1" } } } as never);
    const data = await withoutOptionalEnv(() => api.overview());
    assert.equal(data.encryption.available, true);
    assert.deepEqual(data.encryption.warnings, ["runtime"]);
    assert.ok(!JSON.stringify(data.encryption).includes("must not return"));
  });

  test("non-admin still gets a real FORBIDDEN error", async () => {
    await assert.rejects(
      withoutOptionalEnv(() => caller("user").overview()),
      (error: any) => error?.code === "FORBIDDEN",
    );
  });
});
