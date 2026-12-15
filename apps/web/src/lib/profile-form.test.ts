import { describe, expect, it } from "vitest";

import { profileFormValues, profileTabIds, shouldPrefillProfileForm } from "@/lib/profile-form";

describe("profileFormValues (A05 prefill)", () => {
  it("prefills the real username and fields from the profile DTO", () => {
    expect(
      profileFormValues({
        name: "Alex Example",
        username: "alex_example",
        bio: "hi",
        website: "https://example.test",
        isBusiness: true,
        country: "Poland",
        city: "Warsaw",
        gender: "Other",
        dateOfBirth: "2000-01-02T00:00:00.000Z",
      }),
    ).toEqual({
      name: "Alex Example",
      username: "alex_example",
      bio: "hi",
      website: "https://example.test",
      isBusiness: true,
      country: "Poland",
      city: "Warsaw",
      gender: "Other",
      dateOfBirth: "2000-01-02",
    });
  });

  it("missing fields become empty strings, never placeholder-like values", () => {
    expect(profileFormValues({ name: "Alex", username: null })).toEqual({
      name: "Alex",
      username: "",
      bio: "",
      website: "",
      isBusiness: false,
      country: "",
      city: "",
      gender: "",
      dateOfBirth: "",
    });
  });
});

describe("shouldPrefillProfileForm", () => {
  it("prefills on first load only", () => {
    expect(shouldPrefillProfileForm({ alreadyPrefilled: false, profileLoaded: true, formDirty: false })).toBe(true);
    expect(shouldPrefillProfileForm({ alreadyPrefilled: true, profileLoaded: true, formDirty: false })).toBe(false);
    expect(shouldPrefillProfileForm({ alreadyPrefilled: false, profileLoaded: false, formDirty: false })).toBe(false);
  });

  it("loading never overwrites what the user already typed", () => {
    expect(shouldPrefillProfileForm({ alreadyPrefilled: false, profileLoaded: true, formDirty: true })).toBe(false);
  });
});

describe("profileTabIds (A01 preview)", () => {
  it("bookmarks tab exists only in the owner view", () => {
    expect(profileTabIds(true)).toContain("bookmarks");
    expect(profileTabIds(false)).not.toContain("bookmarks");
    expect(profileTabIds(false)).toEqual(["posts", "replies", "likes", "reposts"]);
  });
});
