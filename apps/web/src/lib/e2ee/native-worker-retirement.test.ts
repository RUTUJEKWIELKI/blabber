import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canRetireNativeWorker, retireNativeWorker } from "./native-worker-retirement";
const gate = vi.hoisted(() => ({ enabled: true }));
vi.mock("./native-dm-config", () => ({ nativeDmEnabled: () => gate.enabled }));

function fixture() {
  const url = "https://stage.example.test/secure-messages?native=true";
  const scriptURL = new URL("/sw.js", url).href;
  const active = {scriptURL};
  const registration = {
    scope: "https://stage.example.test/", active,
    waiting: null as {scriptURL: string} | null,
    installing: null as {scriptURL: string} | null,
    unregister: vi.fn(async () => true),
  };
  const container = {
    controller: active as {scriptURL: string} | null,
    getRegistration: vi.fn(async () => registration as typeof registration | undefined),
  };
  vi.stubGlobal("location", new URL(url));
  vi.stubGlobal("navigator", {serviceWorker: container});
  return {registration, container, scriptURL, active, url};
}
beforeEach(() => {
  gate.enabled = true;
  vi.stubGlobal("isSecureContext", true);
});
afterEach(() => vi.unstubAllGlobals());

describe("native worker retirement", () => {
  it("only observes exact root app-shell registration until explicitly called", async () => {
    const {registration, container, active, url} = fixture();
    expect(await canRetireNativeWorker()).toBe(true);
    expect(container.getRegistration).toHaveBeenCalledWith(url);
    expect(registration.unregister).not.toHaveBeenCalled();
    expect(await retireNativeWorker()).toBe(true);
    expect(registration.unregister).toHaveBeenCalledOnce();
    // An unregister cannot make the existing controlled document safe.
    expect(container.controller).toBe(active);
  });
  it.each(["wrong-scope", "foreign", "query", "unknown-waiting", "unknown-installing"] as const)("never removes an unexpected %s worker", async change => {
    const {registration, container, scriptURL} = fixture();
    if (change === "wrong-scope") registration.scope += "secure-messages";
    if (change === "foreign") container.controller = registration.active = {scriptURL:"https://other.example.test/sw.js"};
    if (change === "query") container.controller = registration.active = {scriptURL:scriptURL+"?custom"};
    if (change === "unknown-waiting") registration.waiting = {scriptURL:"https://stage.example.test/different.js"};
    if (change === "unknown-installing") registration.installing = {scriptURL:"https://stage.example.test/sw.js#unexpected"};
    expect(await canRetireNativeWorker()).toBe(false);
    expect(await retireNativeWorker()).toBe(false);
    expect(registration.unregister).not.toHaveBeenCalled();
  });
  it("is disabled in ordinary builds, insecure contexts, and a fresh uncontrolled document", async () => {
    const {registration, container} = fixture();
    gate.enabled = false;
    expect(await retireNativeWorker()).toBe(false);
    expect(container.getRegistration).not.toHaveBeenCalled();
    gate.enabled = true;
    vi.stubGlobal("isSecureContext", false);
    expect(await retireNativeWorker()).toBe(false);
    vi.stubGlobal("isSecureContext", true);
    container.controller = null;
    expect(await retireNativeWorker()).toBe(false);
    expect(registration.unregister).not.toHaveBeenCalled();
  });
  it("rechecks the current controller after an asynchronous lookup", async () => {
    const {registration, container, scriptURL} = fixture();
    container.getRegistration.mockImplementationOnce(async () => {
      container.controller = {scriptURL};
      return registration;
    });
    expect(await retireNativeWorker()).toBe(false);
    expect(registration.unregister).not.toHaveBeenCalled();
  });
  it("fails closed when the registration disappears or unregister rejects", async () => {
    const {registration, container} = fixture();
    container.getRegistration.mockResolvedValueOnce(undefined);
    expect(await retireNativeWorker()).toBe(false);
    registration.unregister.mockRejectedValueOnce(Error("disabled"));
    expect(await retireNativeWorker()).toBe(false);
    registration.unregister.mockResolvedValueOnce(false);
    expect(await retireNativeWorker()).toBe(false);
  });
});
