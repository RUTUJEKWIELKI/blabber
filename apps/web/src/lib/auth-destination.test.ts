import { describe, expect, it } from "vitest";

import { getAuthDestination } from "./auth-destination";

describe("getAuthDestination", () => {
  it("keeps internal deep links", () => {
    expect(getAuthDestination("/home")).toBe("/home");
    expect(getAuthDestination("/profile/account_1?one=two#section")).toBe("/profile/account_1");
    expect(getAuthDestination("/messages/abc123")).toBe("/messages/abc123");
    expect(getAuthDestination("/users/by-username/ala")).toBe("/users/by-username/ala");
  });

  it("keeps the original discussion across authentication without forwarding parameters", () => {
    expect(getAuthDestination("/posts/post_1-2?lang=en#reply")).toBe("/posts/post_1-2");
    expect(getAuthDestination("/posts/post_1-2/")).toBe("/posts/post_1-2");
    expect(getAuthDestination("/developers")).toBe("/developers");
    expect(getAuthDestination("/tags/%C5%82%C3%B3d%C5%BA")).toBe("/tags/%C5%82%C3%B3d%C5%BA");
  });

  it.each(["/api/auth", "/register/", "/posts/", "/posts/bad/id", "/posts/bad%20id", "/profile/%2Foutside", "/profile/u/other", "/tags/%"])(
    "only allows app destinations (%s)", (path) => {
      expect(getAuthDestination(path)).toBe("/home");
    },
  );

  it("preserves only a known game across sign-in", () => {
    expect(getAuthDestination("/play?game=merge-blocks&next=https://other.example")).toBe("/play?game=merge-blocks");
    expect(getAuthDestination("/play?game=unknown")).toBe("/play");
    expect(getAuthDestination("/play?game=merge-blocks&game=light-grid")).toBe("/play");
    expect(getAuthDestination("//other.example/play?game=merge-blocks")).toBe("/home");
  });

  it("preserves only a canonical secure conversation across sign-in, never a Matrix room ID or other parameters",()=>{
    expect(getAuthDestination("/secure-messages?conversation=canonical-123&roomId=!foreign&next=https://example.test")).toBe("/secure-messages?conversation=canonical-123");
    expect(getAuthDestination("/secure-messages?conversation=one&conversation=two")).toBe("/secure-messages?conversation=");
    expect(getAuthDestination("/secure-messages?conversation=%2Fetc")).toBe("/secure-messages?conversation=");
    expect(getAuthDestination("/secure-messages")).toBe("/secure-messages");
    expect(getAuthDestination("//example.test/secure-messages?conversation=canonical")).toBe("/home");
  });

  it("retains just the exact encryption settings path, never imported credentials or ambiguous aliases", () => {
    expect(getAuthDestination("/settings/encryption")).toBe("/settings/encryption");
    expect(getAuthDestination("/settings/encryption#details")).toBe("/settings/encryption");
    for (const bad of ["/settings/encryption?unexpected=value", "/settings/encryption/", "/settings/encryption/a", "//evil.test/settings/encryption"])
      expect(getAuthDestination(bad)).toBe("/home");
  });

  it("rejects anything that could leave the origin", () => {
    expect(getAuthDestination(undefined)).toBe("/home");
    expect(getAuthDestination("https://evil.example")).toBe("/home");
    expect(getAuthDestination("//evil.example")).toBe("/home");
    expect(getAuthDestination("/\\evil.example")).toBe("/home");
    expect(getAuthDestination("javascript:alert(1)")).toBe("/home");
    expect(getAuthDestination("/login")).toBe("/home");
    expect(getAuthDestination("/home?next=https://evil.example")).toBe("/home");
  });
});
