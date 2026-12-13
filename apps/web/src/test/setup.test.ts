import { describe, expect, it } from "vitest";

describe("web test environment", () => {
  it("provides a document for component tests", () => {
    expect(typeof document).toBe("object");
    expect(document.body).not.toBeNull();
  });
});
