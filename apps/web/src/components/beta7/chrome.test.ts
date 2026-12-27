import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/auth-client", () => ({ authClient: {} }));
vi.mock("@/utils/trpc", () => ({ trpcClient: {} }));
vi.mock("./pwa-update", () => ({ PwaUpdatePrompt: () => null }));
vi.mock("./tour", () => ({ BetaTour: () => null }));
import { isCriticalFlowPath, shouldCaptureClientErrors } from "./chrome";

describe("private message telemetry boundary", () => {
  it("keeps raw async client errors out of all private message routes", () => {
    for (const route of ["/messages", "/messages/", "/messages/thread-1", "/secure-messages", "/secure-messages/"]) {
      expect(shouldCaptureClientErrors(route, false)).toBe(false);
      expect(isCriticalFlowPath(route)).toBe(true);
    }
    expect(shouldCaptureClientErrors("/home", false)).toBe(true);
    expect(shouldCaptureClientErrors("/messages-public", false)).toBe(true);
  });
  it("disables generic error reporting after navigation in a native crypto candidate document", () => {
    for (const route of ["/home", "/settings", "/messages/thread-1", "/secure-messages"]) {
      expect(shouldCaptureClientErrors(route, true)).toBe(false);
    }
  });
});


it("quietly isolates encryption settings and path aliases, even with native flags off",()=>{
  for(const path of ["/settings/encryption","/settings/encryption/","/settings/%65ncryption"]){
    expect(isCriticalFlowPath(path)).toBe(true);
    expect(shouldCaptureClientErrors(path,false)).toBe(false);
  }
  expect(isCriticalFlowPath("/settings")).toBe(false);
});
