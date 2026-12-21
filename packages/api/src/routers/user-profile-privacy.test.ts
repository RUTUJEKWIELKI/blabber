import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { t } from "../index";
import { userRouter } from "./user";

/**
 * A01 regression: the public/stranger representation of a profile is
 * filtered on the server. The owner keeps full access; another user
 * and the owner's own "view as someone else" preview never receive
 * private fields the visibility settings hide. Anonymous callers have
 * no profile procedure at all (protectedProcedure).
 */

const OWNER = {
  id: "owner-1",
  name: "Owner Example",
  verified: true,
  email: "owner@example.test",
  image: null,
  username: "owner_example",
  dateOfBirth: new Date("2000-01-02T00:00:00Z"),
  gender: "Other",
  phoneNumber: "+48 600 000 000",
  country: "Poland",
  city: "Warsaw",
  website: "https://example.test",
  bio: "hello",
  isPrivate: false,
  suspendedUntil: null,
  bannerStyle: null,
  bannerUrl: null,
  statusText: null,
  region: "Mazovia",
  musicStatus: null,
  profileLinks: [],
  birthdayDay: 2,
  birthdayMonth: 1,
  showBirthday: true,
  createdAt: new Date("2024-01-01T00:00:00Z"),
  _count: { posts: 3, followers: 7, following: 5 },
};

function makeCaller({
  viewerId,
  fieldVisibility = {},
  viewerFollowsOwner = false,
}: {
  viewerId: string | null;
  fieldVisibility?: Record<string, string>;
  viewerFollowsOwner?: boolean;
}) {
  const db = {
    user: {
      findFirst: async () => OWNER,
      // Suspension check in protectedProcedure.
      findUnique: async () => OWNER,
    },
    accountState: {
      findMany: async () => [{ userId: OWNER.id, deactivatedAt: null, fieldVisibility }],
    },
    accountDeletion: { findMany: async () => [] },
    blockedUser: { findMany: async () => [] },
    $queryRaw: async () => [{ authorId: OWNER.id, total: 1 }],
    follow: {
      findUnique: async () => (viewerFollowsOwner ? { followerId: viewerId } : null),
      findMany: async ({ select }: { select: { followingId?: boolean } }) =>
        select.followingId && viewerFollowsOwner ? [{ followingId: OWNER.id }] : [],
    },
    followRequest: { findUnique: async () => null },
  };
  const session = viewerId ? { user: { username: "fixture_user", id: viewerId } } : null;
  return t.createCallerFactory(userRouter)({ db, session } as never);
}

describe("user.profile privacy (A01)", () => {
  test("owner sees own email and private details", async () => {
    const caller = makeCaller({ viewerId: OWNER.id });
    const profile = await caller.profile({ userId: OWNER.id });
    assert.equal(profile.isSelf, true);
    assert.equal(profile.verified, true);
    assert.equal(profile.email, OWNER.email);
    assert.equal(profile.phoneNumber, OWNER.phoneNumber);
    assert.equal(profile.followerCount, 7);
    assert.equal(profile.postCount, 3);
  });

  test("another user never receives email/private fields when email is onlyMe (default)", async () => {
    const caller = makeCaller({ viewerId: "stranger-1" });
    const profile = await caller.profile({ userId: OWNER.id });
    assert.equal(profile.isSelf, false);
    assert.equal(profile.email, null);
    assert.equal(profile.dateOfBirth, null);
    assert.equal(profile.gender, null);
    assert.equal(profile.phoneNumber, null);
    assert.equal(profile.birthdayDay, null);
    assert.equal(profile.birthdayMonth, null);
  });

  test("previewAsOther returns the stranger representation to the owner", async () => {
    const caller = makeCaller({
      viewerId: OWNER.id,
      fieldVisibility: {
        email: "onlyMe",
        birthday: "onlyMe",
        location: "onlyMe",
        website: "followers",
        followers: "onlyMe",
      },
    });
    const profile = await caller.profile({ userId: OWNER.id, previewAsOther: true });
    assert.equal(profile.isSelf, false);
    assert.equal(profile.email, null);
    assert.equal(profile.dateOfBirth, null);
    assert.equal(profile.phoneNumber, null);
    assert.equal(profile.birthday, null);
    assert.equal(profile.city, null);
    assert.equal(profile.country, null);
    assert.equal(profile.region, null);
    // Preview counts as a non-follower stranger.
    assert.equal(profile.website, null);
    assert.equal(profile.followerCount, null);
    assert.equal(profile.followingCount, null);
    assert.equal(profile.postCount, 1);
    assert.deepEqual(profile.mutualFollowers, []);
  });

  test("email visibility everyone/followers is honoured for real viewers", async () => {
    const everyone = makeCaller({ viewerId: "stranger-1", fieldVisibility: { email: "everyone" } });
    assert.equal((await everyone.profile({ userId: OWNER.id })).email, OWNER.email);

    const follower = makeCaller({
      viewerId: "fan-1",
      fieldVisibility: { email: "followers" },
      viewerFollowsOwner: true,
    });
    assert.equal((await follower.profile({ userId: OWNER.id })).email, OWNER.email);

    const nonFollower = makeCaller({
      viewerId: "stranger-1",
      fieldVisibility: { email: "followers" },
      viewerFollowsOwner: false,
    });
    assert.equal((await nonFollower.profile({ userId: OWNER.id })).email, null);
  });

  test("previewAsOther cannot upgrade another user's view", async () => {
    const caller = makeCaller({ viewerId: "stranger-1", fieldVisibility: { email: "onlyMe" } });
    const profile = await caller.profile({ userId: OWNER.id, previewAsOther: true });
    assert.equal(profile.email, null);
    assert.equal(profile.isSelf, false);
  });

  test("anonymous callers are rejected (no anonymous profile procedure)", async () => {
    const caller = makeCaller({ viewerId: null });
    await assert.rejects(
      () => caller.profile({ userId: OWNER.id }),
      (error: unknown) => (error as { code?: string }).code === "UNAUTHORIZED",
    );
  });

  test("followers list is gated by the followers visibility, including in preview", async () => {
    const hidden = { fieldVisibility: { followers: "onlyMe" } };
    const stranger = makeCaller({ viewerId: "stranger-1", ...hidden });
    assert.deepEqual(await stranger.followers({ userId: OWNER.id }), { items: [], nextOffset: null });

    const preview = makeCaller({ viewerId: OWNER.id, ...hidden });
    assert.deepEqual(await preview.followers({ userId: OWNER.id, previewAsOther: true }), {
      items: [],
      nextOffset: null,
    });
  });
});
