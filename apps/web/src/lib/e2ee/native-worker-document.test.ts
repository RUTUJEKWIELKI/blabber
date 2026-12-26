import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let check: () => boolean;
const createContainer = () => Object.assign(new EventTarget(),{controller:null as object | null});
let container: ReturnType<typeof createContainer>;
const clock = () => performance.now.bind(performance);
function navigation(workerStart: number) {
  vi.stubGlobal("performance",{now: clock(), getEntriesByType: () => [{workerStart}]});
}

beforeEach(async () => {
  vi.resetModules();
  container = createContainer();
  vi.stubGlobal("navigator",{serviceWorker:container});
  vi.stubGlobal("isSecureContext",true);
  navigation(0);
  check = (await import("./native-worker-document")).nativeWorkerDocumentUncontrolled;
});
afterEach(() => vi.unstubAllGlobals());

describe("monotonic uncontrolled native document", () => {
  it("accepts a genuinely uncontrolled document and never reopens it after controllerchange", () => {
    expect(check()).toBe(true);
    container.dispatchEvent(new Event("controllerchange"));
    expect(check()).toBe(false); // The controller can already be null again.
    expect(check()).toBe(false);
  });
  it("never clears taint after the initial controller disappears", () => {
    container.controller = {};
    expect(check()).toBe(false);
    container.controller = null;
    expect(check()).toBe(false);
  });
  it("blocks a service-worker-served navigation even if currently uncontrolled", () => {
    navigation(42);
    expect(check()).toBe(false);
    navigation(0);
    expect(check()).toBe(false);
  });
  it("does not accept a replacement container or recover from an access failure", () => {
    expect(check()).toBe(true);
    vi.stubGlobal("navigator",{get serviceWorker(){throw Error("denied");}});
    expect(check()).toBe(false);
    vi.stubGlobal("navigator",{serviceWorker:createContainer()});
    expect(check()).toBe(false);
  });
});
