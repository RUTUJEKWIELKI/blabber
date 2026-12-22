import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { test } from "node:test";

import { t } from "../index";
import { domainTxtValue, profileDomain, verifyDomainToken } from "../lib/domain-verification";
import { socialRouter } from "./social";

function setup(userId: string) {
  const row = {
    userId, domain: "example.test", domainToken: "fixture",
    domainVerifiedAt: new Date(Date.now() - 3_600_000) as Date | null,
  };
  const db = {
    user: { findUnique: async () => ({ id: userId, suspendedUntil: null }) },
    userInterest: { findMany: async () => [] },
    guestbookEntry: { findMany: async () => [] },
    userBadge: { findMany: async () => [] },
    profileMeta: {
      findUnique: async () => ({ ...row }),
      upsert: async () => ({ ...row }),
      updateMany: async ({ where, data }: { where: Partial<typeof row>; data: Partial<typeof row> }) => {
        if (Object.entries(where).some(([key, value]) => row[key as keyof typeof row] !== value)) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  const api = t.createCallerFactory(socialRouter)({ db, session: { user: { username: "fixture_user", id: userId } } } as never);
  return { api, row, userId };
}

test("only current complete evidence is shown, and preview never exposes owner-only state", async () => {
  const { api, row, userId } = setup("domain-view");
  const owner = await api.profileMeta({ userId });
  assert.equal(owner.domainToken, "fixture");
  const preview = await api.profileMeta({ userId, previewAsOther: true });
  assert.equal(preview.domainVerified, true);
  assert.equal(preview.domain, "example.test");
  assert.equal(preview.pendingDomain, null);
  assert.equal(preview.domainToken, null);
  const expiry = Date.parse(preview.domainExpiresAt!);
  assert.equal(expiry - Date.parse(preview.domainVerifiedAt!), 30 * 86_400_000);
  assert.equal(profileDomain(row, false, expiry - 1).domainVerified, true);
  assert.equal(profileDomain(row, false, expiry).domain, null);
  assert.equal(profileDomain(row, false, expiry).domainVerifiedAt, null);
  assert.equal(profileDomain(row, true, expiry).pendingDomain, "example.test");
  assert.equal(profileDomain({ ...row, domainToken: null }, false).domainVerified, false);
  assert.equal(profileDomain({ ...row, domainVerifiedAt: new Date(Date.now() + 60_000) }, false).domainVerified, false);
  row.domainVerifiedAt = null;
  assert.equal((await api.profileMeta({ userId, previewAsOther: true })).domain, null);
});

test("starting over preserves the same proof only for the same host; replacing and removing invalidate it", async () => {
  const { api, row } = setup("domain-replace");
  const same = await api.domainStart({ domain: "https://Example.Test/" });
  assert.equal(same.token, "fixture");
  assert.ok(row.domainVerifiedAt);
  const next = await api.domainStart({ domain: "new.test", expectedToken: same.token });
  assert.notEqual(next.token, same.token);
  assert.equal(next.txtValue, domainTxtValue(next.token));
  assert.equal(row.domainVerifiedAt, null);
  await assert.rejects(api.domainStart({ domain: "stale.test", expectedToken: same.token }), { code: "CONFLICT" });
  await assert.rejects(api.domainVerify({ expectedToken: same.token }), { code: "CONFLICT" });
  await assert.rejects(api.domainRemove({ expectedToken: same.token }), { code: "CONFLICT" });
  assert.equal(row.domain, "new.test");
  await api.domainRemove({ expectedToken: next.token });
  assert.equal(row.domain, null);
  assert.equal(row.domainToken, null);
  assert.equal(row.domainVerifiedAt, null);
});

test("a fresh check renews the proof, and a completed negative check withdraws it", async (ctx) => {
  const { api, row } = setup("domain-refresh");
  const previous = row.domainVerifiedAt!;
  const txt = ctx.mock.method(dns, "resolveTxt", async (host: string) =>
    host === "_incommon-verify.example.test" ? [["incommon-", "verify=fixture"]] : []);
  ctx.mock.method(dns, "lookup", async () => { throw Object.assign(new Error(), { code: "ENOTFOUND" }); });
  const result = await api.domainVerify({ expectedToken: "fixture" });
  assert.equal(result.method, "dns");
  assert.ok(row.domainVerifiedAt! > previous);
  txt.mock.mockImplementation(async () => []);
  assert.equal((await api.domainVerify()).verified, false);
  assert.equal(row.domainVerifiedAt, null);
  assert.equal(row.domainToken, "fixture");
});

test("a transient failure does not renew or prematurely erase an existing proof", async (ctx) => {
  const { api, row } = setup("domain-transient");
  const previous = row.domainVerifiedAt;
  ctx.mock.method(dns, "resolveTxt", async () => []);
  ctx.mock.method(dns, "lookup", async () => { throw new Error("Temporarily unavailable"); });
  const result = await api.domainVerify();
  assert.equal(result.verified, false);
  assert.equal(result.reason, "unavailable");
  assert.equal(row.domainVerifiedAt, previous);
});

test("late negative and positive results cannot modify a replacement challenge", async (ctx) => {
  const { api, row } = setup("domain-race");
  let found = false;
  ctx.mock.method(dns, "resolveTxt", async () => {
    row.domain = "replacement.test";
    row.domainToken = "replacement";
    row.domainVerifiedAt = null;
    return found ? [[domainTxtValue("fixture")]] : [];
  });
  ctx.mock.method(dns, "lookup", async () => { throw Object.assign(new Error(), { code: "ENOTFOUND" }); });
  for (const match of [true, false]) {
    found = match;
    Object.assign(row, { domain: "example.test", domainToken: "fixture", domainVerifiedAt: new Date() });
    await assert.rejects(api.domainVerify(), { code: "CONFLICT" });
    assert.equal(row.domainVerifiedAt, null);
    assert.equal(row.domain, "replacement.test");
  }
});

test("the seventh live check in one minute is rejected before more DNS work", async (ctx) => {
  const { api } = setup("domain-budget");
  const txt = ctx.mock.method(dns, "resolveTxt", async () => [[domainTxtValue("fixture")]]);
  for (let i = 0; i < 6; i++) await api.domainVerify();
  const calls = txt.mock.callCount();
  await assert.rejects(api.domainVerify(), { code: "TOO_MANY_REQUESTS" });
  assert.equal(txt.mock.callCount(), calls);
});

test("the exact hostname and checked address reach the HTTPS adapter; only HTML head metadata counts", async () => {
  const tag = '<meta content="fixture" name="incommon-verify">';
  const check = (body: string, type = "text/html; charset=utf-8", status = 200) =>
    verifyDomainToken("example.test", "fixture", {
      resolveTxt: async () => [],
      lookupAll: async () => [{ address: "93.184.216.34" }],
      requestHomepage: async (host, address) => {
        assert.equal(host, "example.test");
        assert.equal(address, "93.184.216.34");
        return new Response(body, { status, headers: { "content-type": type } });
      },
    });
  assert.equal((await check(`<head><meta charset="utf-8">${tag}</head>`)).method, "metatag");
  assert.equal((await check(`<body>${tag}</body>`)).verified, false);
  assert.equal((await check(tag, "text/plain")).verified, false);
  assert.equal((await check(tag + " ".repeat(256 * 1024))).verified, false);
  assert.equal((await check(tag, "text/html", 302)).verified, false);
  assert.equal((await check("", "text/html", 503)).reason, "unavailable");
});
