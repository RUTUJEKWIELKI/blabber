import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ApiMetricsRegistry, apiMetrics, metricsMiddleware,
  configStatus,
  degradedSection,
  envPresence,
  parseDeployHistory,
  percentile,
  probeLiveKit,
  probeRedis,
  probeSmtp,
  shapeBackups,
  shapeMigrations,
  truncateText,
} from "./monitoring";

describe("percentile", () => {
  it("uses nearest-rank and handles empty input", () => {
    assert.equal(percentile([], 50), null);
    assert.equal(percentile([10], 95), 10);
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100];
    assert.equal(percentile(sorted, 50), 5);
    assert.equal(percentile(sorted, 95), 100);
    assert.equal(percentile(sorted, 99), 100);
  });
});

describe("ApiMetricsRegistry", () => {
  it("keeps a bounded window but counts totals forever", () => {
    const registry = new ApiMetricsRegistry(3);
    for (let i = 0; i < 5; i++) registry.record("post.feed", i * 10, i !== 4, 1000 + i);
    const snap = registry.snapshot();
    assert.equal(snap.windowSize, 3);
    assert.equal(snap.totalRecorded, 5);
    assert.equal(snap.errors, 1);
    assert.equal(snap.since, new Date(1002).toISOString());
    assert.equal(snap.p50Ms, 30);
    assert.equal(snap.topPaths[0]!.path, "post.feed");
    assert.equal(snap.topPaths[0]!.count, 3);
  });

  it("keeps interaction percentiles even when the most frequent paths are reads", () => {
    const registry = new ApiMetricsRegistry();
    for (let i = 0; i < 10; i++) registry.record("post.list", 1, true);
    for (const ms of [3, 5, 120]) registry.record("post.create", ms, true);
    assert.deepEqual(registry.snapshot(1).interactionPaths, [
      { path: "post.create", count: 3, errors: 0, avgMs: 43, p50Ms: 5, p95Ms: 120 },
      ...["post.toggleLike", "chat.sendMessage"].map(path => ({ path, count: 0, errors: 0, avgMs: null, p50Ms: null, p95Ms: null })),
    ]);
  });

  it("counts failed tRPC results as well as thrown errors", async () => {
    apiMetrics.reset();
    try {
      const record = metricsMiddleware();
      await record({ path: "post.create", next: async () => ({ ok: false }) });
      await assert.rejects(record({ path: "post.create", next: async () => { throw new Error("gone"); } }));
      await record({ path: "post.create", next: async () => ({ ok: true }) });
      assert.equal(apiMetrics.snapshot().errors, 2);
    } finally { apiMetrics.reset(); }
  });

  it("reports nulls when empty and ranks paths by volume", () => {
    const registry = new ApiMetricsRegistry(100);
    assert.equal(registry.snapshot().p95Ms, null);
    registry.record("a.b", 10, true);
    registry.record("c.d", 200, false);
    registry.record("c.d", 300, true);
    const snap = registry.snapshot();
    assert.equal(snap.topPaths[0]!.path, "c.d");
    assert.equal(snap.topPaths[0]!.errors, 1);
    assert.equal(snap.errorRate, 1 / 3);
  });
});

describe("envPresence / configStatus", () => {
  it("reports booleans only, blank counts as unset", () => {
    const groups = envPresence({ A: "x", B: "  " }, [{ group: "g", keys: ["A", "B", "C"] }]);
    assert.deepEqual(groups, [
      {
        group: "g",
        keys: [
          { key: "A", set: true },
          { key: "B", set: false },
          { key: "C", set: false },
        ],
      },
    ]);
    assert.equal(JSON.stringify(groups).includes('"x"'), false);
  });

  it("classifies complete, partial and absent config", () => {
    assert.equal(configStatus({}, ["A", "B"]), "not-configured");
    assert.equal(configStatus({ A: "1" }, ["A", "B"]), "degraded");
    assert.equal(configStatus({ A: "1", B: "2" }, ["A", "B"]), "ok");
  });
});

describe("shapeBackups / parseDeployHistory", () => {
  it("keeps only .dump files, newest first", () => {
    const items = shapeBackups([
      { name: "incommon-a.dump", bytes: 10, modifiedAt: new Date("2026-12-01T00:00:00Z") },
      { name: "incommon-b.dump.sha256", bytes: 1, modifiedAt: new Date("2026-12-03T00:00:00Z") },
      { name: "incommon-c.dump", bytes: 20, modifiedAt: new Date("2026-12-02T00:00:00Z") },
    ]);
    assert.deepEqual(items.map((i) => i.name), ["incommon-c.dump", "incommon-a.dump"]);
  });

  it("parses JSON lines and skips malformed ones", () => {
    const items = parseDeployHistory(
      [
        '{"at":"2026-12-10T10:00:00Z","version":"0.2.0","commit":"abc123"}',
        "not json",
        '{"version":"missing at"}',
        '{"at":"2026-12-12T10:00:00Z","by":"ops"}',
        "",
      ].join("\n"),
    );
    assert.equal(items.length, 2);
    assert.equal(items[0]!.by, "ops");
    assert.equal(items[1]!.commit, "abc123");
  });
});

describe("shapeMigrations", () => {
  it("classifies applied, unfinished and rolled-back rows", () => {
    const summary = shapeMigrations([
      {
        migration_name: "b",
        started_at: "2026-12-02T00:00:00Z",
        finished_at: null,
        rolled_back_at: null,
        applied_steps_count: 0,
      },
      {
        migration_name: "a",
        started_at: "2026-12-01T00:00:00Z",
        finished_at: "2026-12-01T00:01:00Z",
        rolled_back_at: null,
        applied_steps_count: 1,
      },
    ]);
    assert.equal(summary.total, 2);
    assert.equal(summary.applied, 1);
    assert.equal(summary.unfinished, 1);
    assert.equal(summary.latest, "a");
    assert.equal(summary.items[0]!.state, "unfinished");
  });
});

describe("probes without config", () => {
  it("report not-configured instead of erroring", async () => {
    assert.equal((await probeRedis({})).status, "not-configured");
    assert.equal((await probeSmtp({})).status, "not-configured");
    assert.equal((await probeLiveKit({})).status, "not-configured");
    assert.equal((await probeRedis({ REDIS_URL: "not a url" })).status, "degraded");
    assert.equal(
      (await probeLiveKit({ LIVEKIT_API_KEY: "k" })).status,
      "degraded",
    );
  });
});

describe("truncateText", () => {
  it("caps long messages and nulls non-strings", () => {
    assert.equal(truncateText("short"), "short");
    assert.equal(truncateText("x".repeat(300))?.length, 201);
    assert.equal(truncateText(null), null);
    assert.equal(truncateText(42), null);
  });
});

describe("degradedSection", () => {
  it("passes through a healthy section and degrades a failing one", async () => {
    assert.equal(await degradedSection(Promise.resolve(42), 0), 42);
    assert.equal(
      await degradedSection(Promise.reject(new Error("redis down")), "unavailable"),
      "unavailable",
    );
  });
});
