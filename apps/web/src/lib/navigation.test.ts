import { describe, expect, it } from "vitest";

import { navPageForPath, normalizePathname, ROUTE_NAV_PAGES } from "./navigation";

describe("navPageForPath (A07)", () => {
  it("maps every app route to its own navigation section", () => {
    for (const [path, page] of ROUTE_NAV_PAGES) {
      expect(navPageForPath(path), path).toBe(page);
    }
  });

  it("regression: sections that used to highlight the wrong item", () => {
    expect(navPageForPath("/live")).toBe("live"); // was Messages
    expect(navPageForPath("/daily")).toBe("daily"); // was Explore
    expect(navPageForPath("/projects")).toBe("projects"); // was Explore
    expect(navPageForPath("/friends")).toBe("friends"); // was Profile
    expect(navPageForPath("/studio")).toBe("studio"); // was Profile
    expect(navPageForPath("/spaces")).toBe("spaces"); // was Messages
    expect(navPageForPath("/boards")).toBe("boards"); // was Bookmarks
    expect(navPageForPath("/personalize")).toBe("personalize"); // was missing
    expect(navPageForPath("/settings")).toBe("settings"); // was Profile
  });

  it("keeps nested routes in their section", () => {
    expect(navPageForPath("/messages/abc-123")).toBe("messages");
    expect(navPageForPath("/tags/rowery")).toBe("explore");
    expect(navPageForPath("/admin/users")).toBe("admin");
  });

  it("ignores query params, hash and trailing slashes (refresh/history safe)", () => {
    expect(navPageForPath("/live?room=1")).toBe("live");
    expect(navPageForPath("/projects?project=42#top")).toBe("projects");
    expect(navPageForPath("/personalize/")).toBe("personalize");
    expect(navPageForPath("//boards//")).toBe("boards");
    expect(normalizePathname("/search?q=a%20b")).toBe("/search");
  });

  it("marks nothing for public, detail and unknown routes", () => {
    expect(navPageForPath("/")).toBeNull();
    expect(navPageForPath("/login?returnTo=/live")).toBeNull();
    expect(navPageForPath("/posts/123")).toBeNull();
    expect(navPageForPath("/users/123")).toBeNull();
    expect(navPageForPath("/users/by-username/ktos")).toBeNull();
    expect(navPageForPath("/does-not-exist")).toBeNull();
    expect(navPageForPath("")).toBeNull();
  });
});
