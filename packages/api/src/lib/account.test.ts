import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  applyProfilePrivacy,
  buildMediaManifest,
  configuredProviders,
  deletionDate,
  deletionDue,
  deletionState,
  deviceKey,
  fieldVisibleTo,
  isNewDevice,
  normalizeFieldVisibility,
  smtpConfigured,
} from "./account";

describe("configuredProviders / smtpConfigured", () => {
  test("requires both id and secret", () => {
    assert.deepEqual(configuredProviders({ GOOGLE_CLIENT_ID: "x" }), {
      google: false,
      github: false,
      apple: false,
    });
    assert.deepEqual(
      configuredProviders({ GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "y", APPLE_CLIENT_ID: "a", APPLE_CLIENT_SECRET: " " }),
      { google: true, github: false, apple: false },
    );
  });
  test("smtp needs host and from", () => {
    assert.equal(smtpConfigured({ SMTP_HOST: "mail.example" }), false);
    assert.equal(smtpConfigured({ SMTP_HOST: "mail.example", SMTP_FROM: "a@b.c" }), true);
  });
});

describe("deletion grace", () => {
  const requestedAt = new Date("2026-12-15T00:00:00Z");
  test("deleteAfter is exactly 30 days later", () => {
    assert.equal(deletionDate(requestedAt).toISOString(), "2027-01-14T00:00:00.000Z");
  });
  test("states: grace with days left, due, cancelled, completed, none", () => {
    const row = { requestedAt, deleteAfter: deletionDate(requestedAt) };
    assert.deepEqual(deletionState(null), { status: "none" });
    const grace = deletionState(row, new Date("2026-12-25T00:00:00Z"));
    assert.equal(grace.status, "grace");
    if (grace.status === "grace") assert.equal(grace.daysLeft, 20);
    assert.equal(deletionState(row, new Date("2027-01-14T00:00:00Z")).status, "due");
    assert.equal(deletionState({ ...row, cancelledAt: requestedAt }).status, "cancelled");
    assert.equal(deletionState({ ...row, completedAt: requestedAt }).status, "completed");
  });
  test("deletionDue never fires for cancelled/completed/early rows", () => {
    const row = { deleteAfter: deletionDate(requestedAt) };
    const after = new Date("2027-02-01T00:00:00Z");
    assert.equal(deletionDue(row, after), true);
    assert.equal(deletionDue(row, requestedAt), false);
    assert.equal(deletionDue({ ...row, cancelledAt: requestedAt }, after), false);
    assert.equal(deletionDue({ ...row, completedAt: requestedAt }, after), false);
  });
});

describe("field visibility", () => {
  test("normalizes untrusted JSON", () => {
    assert.deepEqual(normalizeFieldVisibility({ email: "everyone", bogus: "everyone", website: "nope" }), {
      email: "everyone",
    });
    assert.deepEqual(normalizeFieldVisibility(null), {});
    assert.deepEqual(normalizeFieldVisibility("everyone"), {});
  });
  test("defaults: email onlyMe, rest everyone", () => {
    const stranger = { isSelf: false, viewerFollowsOwner: false };
    assert.equal(fieldVisibleTo({}, "email", stranger), false);
    assert.equal(fieldVisibleTo({}, "website", stranger), true);
    assert.equal(fieldVisibleTo({}, "email", { isSelf: true, viewerFollowsOwner: false }), true);
  });
  test("followers visibility follows the follow edge", () => {
    const map = { location: "followers" as const };
    assert.equal(fieldVisibleTo(map, "location", { isSelf: false, viewerFollowsOwner: true }), true);
    assert.equal(fieldVisibleTo(map, "location", { isSelf: false, viewerFollowsOwner: false }), false);
  });
  test("applyProfilePrivacy nulls hidden fields, keeps self intact", () => {
    const dto = { email: "a@b.c", birthday: { day: 1, month: 2 }, city: "X", country: "Y", website: "https://x", followerCount: 5 };
    const map = { birthday: "onlyMe" as const, location: "followers" as const, followers: "onlyMe" as const };
    const out = applyProfilePrivacy(dto, map, { isSelf: false, viewerFollowsOwner: false });
    assert.deepEqual(out, {
      email: null, birthday: null, city: null, country: null, website: "https://x", followerCount: null,
      // Always-private fields are stripped even if the DTO carried them.
      dateOfBirth: null, gender: null, phoneNumber: null, birthdayDay: null, birthdayMonth: null,
      showBirthday: false, region: null, mutualFollowers: [],
    });
    assert.equal(applyProfilePrivacy(dto, map, { isSelf: true, viewerFollowsOwner: false }), dto);
  });
  test("applyProfilePrivacy strips always-private fields even when every field is public", () => {
    const dto = {
      email: "a@b.c", dateOfBirth: "2000-01-01", gender: "Other", phoneNumber: "123",
      birthdayDay: 1, birthdayMonth: 2, birthday: { day: 1, month: 2 }, showBirthday: true,
      city: "X", country: "Y", region: "Z", website: "https://x", followerCount: 5,
      mutualFollowers: [{ id: "u2" }],
    };
    const map = {
      email: "everyone" as const, birthday: "everyone" as const, location: "everyone" as const,
      website: "everyone" as const, followers: "everyone" as const,
    };
    const out = applyProfilePrivacy(dto, map, { isSelf: false, viewerFollowsOwner: false });
    assert.equal(out.email, "a@b.c");
    assert.equal(out.dateOfBirth, null);
    assert.equal(out.gender, null);
    assert.equal(out.phoneNumber, null);
    assert.equal(out.birthdayDay, null);
    assert.deepEqual(out.birthday, { day: 1, month: 2 });
    assert.equal(out.followerCount, 5);
  });
});

describe("new device detection", () => {
  const chromeWin = { ipAddress: "1.2.3.4", userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36" };
  test("deviceKey is coarse across UA version churn", () => {
    const newer = { ...chromeWin, userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/141.0 Safari/537.36" };
    assert.equal(deviceKey(chromeWin), deviceKey(newer));
    assert.equal(deviceKey(chromeWin), "windows/chrome@1.2.3.4");
  });
  test("first login never flagged; unseen key flagged; seen key not", () => {
    assert.equal(isNewDevice([], chromeWin), false);
    assert.equal(isNewDevice([deviceKey(chromeWin)], chromeWin), false);
    assert.equal(isNewDevice([deviceKey(chromeWin)], { ...chromeWin, ipAddress: "5.6.7.8" }), true);
  });
});

describe("media manifest", () => {
  test("dedupes, drops empty/non-http, keeps kind", () => {
    assert.deepEqual(
      buildMediaManifest([
        { url: "https://cdn.example/a.jpg", kind: "post-image", sourceId: "p1" },
        { url: "https://cdn.example/a.jpg", kind: "avatar" },
        { url: null, kind: "post-image" },
        { url: "data:image/png;base64,x", kind: "post-image" },
        { url: "https://cdn.example/b.mp4", kind: "message-media" },
      ]),
      [
      { url: "https://cdn.example/a.jpg", kind: "post-image", sourceId: "p1" },
      { url: "https://cdn.example/b.mp4", kind: "message-media" },
    ]);
  });
});
