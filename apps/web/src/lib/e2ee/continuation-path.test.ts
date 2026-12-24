import { describe, expect, it } from "vitest";
import { secureReturnPath } from "./continuation-path";
describe("secure inbox login continuation", () => {
  it("preserves a valid native candidate without falling into the Matrix inbox", () =>
    expect(secureReturnPath("?conversation=abc_123&native=true")).toBe(
      "/secure-messages?conversation=abc_123&native=true",
    ));
  it("keeps malformed native intent denied", () => {
    expect(secureReturnPath("?conversation=abc&native=true&native=true")).toBe(
      "/secure-messages?conversation=abc&native=invalid",
    );
    expect(secureReturnPath("?native=false")).toBe(
      "/secure-messages?conversation=&native=invalid",
    );
    expect(
      secureReturnPath(
        "?conversation=https%3A%2F%2Fexample.invalid&native=true",
      ),
    ).toBe("/secure-messages?conversation=&native=true");
  });
  it("preserves the prior Matrix-only return path", () => {
    expect(secureReturnPath("?conversation=a")).toBe(
      "/secure-messages?conversation=a",
    );
    expect(secureReturnPath("?conversation=a&conversation=b")).toBe(
      "/secure-messages?conversation=",
    );
    expect(secureReturnPath("")).toBe("/secure-messages");
  });
});

describe("native secure management and group return paths", () => {
  it("retains only the exact explicit device or group target through sign-in", () => {
    expect(secureReturnPath("?native=true&devices=true")).toBe("/secure-messages?native=true&devices=true");
    expect(secureReturnPath("?native=true&group=true&conversation=private_123")).toBe("/secure-messages?conversation=private_123&native=true&group=true");
  });
  it("never falls back to another transport on malformed or conflicting native targets", () => {
    for (const search of ["?devices=true", "?native=true&devices=false", "?native=true&devices=true&devices=true", "?native=true&devices=true&conversation=x", "?native=true&devices=true&group=true", "?native=true&group=true", "?native=true&group=true&conversation=a&conversation=b", "?native=false&group=true&conversation=x"]) {
      expect(secureReturnPath(search), search).toBe("/secure-messages?native=invalid");
    }
  });
});
