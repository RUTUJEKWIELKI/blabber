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
