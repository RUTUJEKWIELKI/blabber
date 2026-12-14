import { describe, expect, it } from "vitest";

import { getAuthDestination } from "./auth-destination";

describe("getAuthDestination", () => {
  it("keeps internal deep links", () => {
    expect(getAuthDestination("/home")).toBe("/home");
    expect(getAuthDestination("/messages/abc123")).toBe("/messages/abc123");
    expect(getAuthDestination("/users/by-username/ala")).toBe("/users/by-username/ala");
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
