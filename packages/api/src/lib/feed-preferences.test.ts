import assert from "node:assert/strict";
import test from "node:test";

import type { Context } from "../context";
import { feedPreferencesRouter } from "../routers/feed-preferences";
import { applyFeedPreferences, feedPreferenceSchema, type FeedPreferences } from "./feed-preferences";
import { publishPostMetaSchema } from "./publish-post-meta";
import { serializePostMeta } from "./social";

const prefs: FeedPreferences = { revision: "none", languages: ["pl"], more: ["coding"], less: ["gaming"] };
const features = (topic: string, language?: string) => ({
  topic, language, authorId: "creator", interest: 0, publishedAtMs: 42, relationship: 0, usefulEngagedPeople: 0,
});

test("language filters use explicit declarations; they never add IDs or infer unknown languages", () => {
  const eligible = new Map([
    ["polish", features("coding", "pl")],
    ["french", features("coding", "fr")],
    ["unknown", features("gaming")],
    ["uncatalogued", features("unknown-tag", "unexpected")],
    ["restricted", features("gaming", "fr")],
  ]);
  const result = applyFeedPreferences(eligible, prefs, new Set(["polish", "french", "unknown", "uncatalogued", "missing"]));
  assert.deepEqual([...result.keys()], ["polish", "unknown", "uncatalogued", "restricted"]);
  assert.deepEqual(result.get("polish")?.preferenceReasons, ["more", "language"]);
  assert.equal(result.get("polish")?.preferenceDelta, 0.1);
  assert.deepEqual(result.get("unknown")?.preferenceReasons, ["less"]);
  assert.equal(result.get("unknown")?.preferenceDelta, -0.07);
  assert.equal(result.get("uncatalogued")?.preferenceDelta, 0);
  assert.equal(result.get("restricted")?.preferenceDelta, 0);
  assert.deepEqual(result.get("restricted")?.preferenceReasons, []);
  assert.equal(eligible.size, 5);
  const reset = applyFeedPreferences(eligible, { ...prefs, languages: [], more: [], less: [] }, new Set(eligible.keys()));
  assert.deepEqual([...reset.keys()], [...eligible.keys()]);
  assert.ok([...reset.values()].every(item => item.preferenceDelta === 0 && !item.preferenceReasons.length));
});

test("reject contradictory, repeated and out-of-catalog choices, raw IDs and report signals", () => {
  for (const invalid of [
    { more: ["gaming"] }, { more: ["coding", "coding"] }, { languages: ["pl", "pl"] },
    { languages: ["unknown"] }, { less: ["private-topic"] }, { postId: "p1" }, { reports: ["coding"] },
  ]) assert.equal(feedPreferenceSchema.safeParse({ ...prefs, ...invalid }).success, false);
});

test("language belongs to author-declared metadata, never a default on historical posts", () => {
  const meta = publishPostMetaSchema.parse({ visibility: "public", language: "pt-BR" });
  assert.equal(serializePostMeta(meta).language, "pt-BR");
  assert.equal(serializePostMeta({ visibility: "public" }).language, undefined);
  assert.equal(publishPostMetaSchema.safeParse({ visibility: "public", language: "auto" }).success, false);
});

test("reading and writing private settings require a matching session and the local preview gate", async (t) => {
  const prev = { NODE_ENV: process.env.NODE_ENV, FOR_YOU_PREVIEW: process.env.FOR_YOU_PREVIEW };
  t.after(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
  const db = { user: { findUnique: async () => ({ suspendedUntil: null }) } } as unknown as Context["db"];
  const viewerId = "viewer";
  const caller = feedPreferencesRouter.createCaller({ db, session: { user: { username: "fixture_user", id: viewerId } } as Context["session"] });
  const guest = feedPreferencesRouter.createCaller({ db, session: null });
  process.env.FOR_YOU_PREVIEW = "true";
  process.env.NODE_ENV = "test";
  await assert.rejects(guest.read({ viewerId }), { code: "UNAUTHORIZED" });
  await assert.rejects(caller.read({ viewerId: "another" }), { code: "FORBIDDEN" });
  await assert.rejects(caller.save({ viewerId: "another", preferences: prefs }), { code: "FORBIDDEN" });
  const storeFailure = async () => { throw new Error("Synthetic private choice"); };
  const broken = feedPreferencesRouter.createCaller({
    db: { ...db, feedPreference: { findUnique: storeFailure, createMany: storeFailure } } as unknown as Context["db"],
    session: { user: { username: "fixture_user", id: viewerId } } as Context["session"],
  });
  const cleanError = { code: "INTERNAL_SERVER_ERROR", message: "INTERNAL_SERVER_ERROR", cause: undefined };
  await assert.rejects(broken.read({ viewerId }), cleanError);
  await assert.rejects(broken.save({ viewerId, preferences: prefs }), cleanError);
  process.env.NODE_ENV = "production";
  await assert.rejects(caller.read({ viewerId }), { code: "NOT_FOUND" });
  await assert.rejects(caller.save({ viewerId, preferences: prefs }), { code: "NOT_FOUND" });
  process.env.NODE_ENV = "development";
  delete process.env.FOR_YOU_PREVIEW;
  await assert.rejects(caller.read({ viewerId }), { code: "NOT_FOUND" });
});
