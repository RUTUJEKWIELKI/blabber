import assert from "node:assert/strict";
import { test } from "node:test";
import { isRestrictedPostLabel } from "@blabber/auth/content-policy";
import { presentContentPreferences, readContentPreferences } from "../lib/content-preferences";
import { accountRouter } from "./account";

test("local labels escalate without profiling innocent discussions or claiming image inspection", () => {
  for (const label of ["NSFW", "🔞 18+", "Adult content", "tReŚcI Dla Dorosłych", "sexually explicit", "solo para adultos"])
    assert.equal(isRestrictedPostLabel({ contentWarning: label }), true);
  for (const content of ["[ＮＳＦＷ] example", " 18+: example", "#NSFW example"])
    assert.equal(isRestrictedPostLabel({ content }), true);
  for (const text of ["An NSFW filter proposal", "The 18+ age gate explained", "Breaking news", "Photosensitivity"])
    assert.equal(isRestrictedPostLabel({ title: text, content: text }), false);
  assert.equal(isRestrictedPostLabel({ contentWarning: "discussion of grief" }), false);
});

test("saved warning preferences are private to the session; server rejects forged grants or target IDs", async () => {
  type Pref = { display: "hide" | "blur"; recommendations: "standard" | "less" };
  const prefs = new Map<string, Pref>();
  const db = {
    user: { findUnique: async () => ({ suspendedUntil: null }) },
    contentPreference: {
      findUnique: async ({ where }: { where: { userId: string } }) => prefs.get(where.userId) ?? null,
      upsert: async ({ where, update }: { where: { userId: string }; update: Pref }) => prefs.set(where.userId, update),
    },
  };
  const caller = (id: string | null) => accountRouter.createCaller({ db, session: id ? { user: { username: "fixture_user", id } } : null } as never);
  const a = caller("content-test-a"), b = caller("content-test-b");
  const input = { display: "hide", recommendations: "standard" } as const;
  const initial = { display: "blur", recommendations: "less", canAutoShow: false };
  assert.deepEqual(await a.contentPreferences(), initial);
  assert.deepEqual(await a.setContentPreferences(input), { ...input, canAutoShow: false });
  assert.deepEqual(await a.contentPreferences(), { ...input, canAutoShow: false });
  assert.deepEqual(await b.contentPreferences(), initial);
  for (const changed of [{ display: "show" }, { userId: "content-test-b" }, { canAutoShow: true }, { dateOfBirth: "1970-01-01" }])
    await assert.rejects(a.setContentPreferences({ ...input, ...changed } as never), { code: "BAD_REQUEST" });
  await assert.rejects(caller(null).contentPreferences(), { code: "UNAUTHORIZED" });
  await assert.rejects(caller(null).setContentPreferences(input), { code: "UNAUTHORIZED" });
  assert.deepEqual(await b.contentPreferences(), initial);
});

test("unknown preference state and missing migration fail closed", async () => {
  const safe = { display: "hide", recommendations: "less", canAutoShow: false };
  assert.deepEqual(presentContentPreferences({ display: "show", recommendations: "boost" }), safe);
  const db = { contentPreference: { findUnique: async () => { throw Object.assign(new Error(), { code: "P2021" }); } } };
  assert.deepEqual(await readContentPreferences(db as never, "viewer"), safe);
  await assert.rejects(readContentPreferences({ contentPreference: { findUnique: async () => { throw new Error("offline"); } } } as never, "viewer"), /offline/);
});
