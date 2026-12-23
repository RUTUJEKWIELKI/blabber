import { describe, expect, it } from "vitest";
import { validatePilotOrigin } from "./pilot-config";

describe("private encrypted pilot configuration", () => {
  it("is absent unless enabled and the operator provides one HTTPS origin", () => {
    expect(validatePilotOrigin(false, "https://matrix.example.test", "https://app.example.test")).toBeNull();
    expect(validatePilotOrigin(true, undefined, "https://app.example.test")).toBeNull();
    expect(validatePilotOrigin(true, "https://matrix.example.test/", "https://app.example.test")).toBe("https://matrix.example.test");
    for (const raw of ["https://name:password@matrix.example.test", "https://matrix.example.test/path", "https://matrix.example.test/?token=one", "https://matrix.example.test/#test", "file:///tmp/test", "http://matrix.example.test"]) {
      expect(validatePilotOrigin(true, raw, "https://app.example.test"), raw).toBeNull();
    }
  });
  it("allows local insecure HTTP only from a local page to a local test endpoint", () => {
    expect(validatePilotOrigin(true, "http://127.0.0.1:8008", "http://localhost:3001")).toBe("http://127.0.0.1:8008");
    expect(validatePilotOrigin(true, "http://127.0.0.1:8008", "https://app.example.test")).toBeNull();
    expect(validatePilotOrigin(true, "https://matrix.example.test", "http://app.example.test")).toBeNull();
  });
});
