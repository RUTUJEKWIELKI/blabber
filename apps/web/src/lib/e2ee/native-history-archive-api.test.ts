import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ api: "", stepUp: vi.fn() }));
vi.mock("@/lib/server-url", () => ({ getServerOrigin: () => fixture.api }));
vi.mock("@/lib/step-up", () => ({ requestStepUp: fixture.stepUp }));
const status = { revision: 0, present: false, size: 0, updatedAt: null };
const fetcher = vi.fn();

function page(address = "https://127.0.0.1:3001") {
  vi.stubGlobal("location", new URL(address));
}
function worker(controller: object | null = null) {
  vi.stubGlobal("navigator", { serviceWorker: { controller } });
}
async function statusRequest() {
  const { nativeArchiveStatus } = await import("./native-history-archive-api");
  return nativeArchiveStatus("fixture-owner");
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_PILOT", "true");
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT", "true");
  vi.stubEnv("VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT", "true");
  page();
  worker();
  vi.stubGlobal("isSecureContext", true);
  fixture.api = "https://127.0.0.1:3000";
  fixture.stepUp.mockReset();
  fetcher.mockReset().mockResolvedValue({ ok: true, status: 200, json: async () => status });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("native read-only history archive loopback transport", () => {
  it.each([
    ["http://localhost:3001","http://127.0.0.1:3000"],
    ["https://localhost:3001","https://127.0.0.1:3000"],
    ["https://127.0.0.1:3001","https://localhost:3000"],
    ["https://127.0.0.1:3001",""],
  ])("pins exact %s document and %s API origins", async (document, api) => {
    page(document); fixture.api = api;
    const { nativeHistoryArchiveEnabled } = await import("./native-dm-config");
    expect(nativeHistoryArchiveEnabled()).toBe(true);
    await expect(statusRequest()).resolves.toEqual(status);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith((api || document)+"/api/secure-messages/mls/history-archive/status",
      expect.objectContaining({ method: "POST", credentials: "include", redirect: "error", cache: "no-store",
        body: JSON.stringify({ expectedOwnerId: "fixture-owner" }) }));
  });
  it.each([
    "http://127.0.0.1:3000", "https://external.example", "https://localhost.example",
    "https://127.0.0.2:3000", "https://127.1:3000", "https://LOCALHOST:3000",
    "https://127.0.0.1:3000/", "https://127.0.0.1:3000/path",
    "https://127.0.0.1:3000?q=1", "https://127.0.0.1:3000#fragment",
    "https://fixture@127.0.0.1:3000", "ftp://localhost:3000", "not-a-url",
  ])("rejects a downgrade, remote or noncanonical API %s before fetch", async api => {
    fixture.api = api;
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["https://outside.example", "http://outside.example", "https://[::1]:3001"])("rejects document %s before fetch", async document => {
    page(document);
    const { nativeHistoryArchiveEnabled } = await import("./native-dm-config");
    expect(nativeHistoryArchiveEnabled()).toBe(false);
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("fails closed for missing secure context, existing root worker, and missing service worker API", async () => {
    vi.stubGlobal("isSecureContext", false);
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    vi.stubGlobal("isSecureContext", true);
    worker({}); // Prior PWA's active controller is not safe for native crypto.
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    vi.stubGlobal("navigator", {});
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("disabling the explicit archive flag prevents network access", async () => {
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT", "false");
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("discarded status if effective API origin changes while the request is in flight", async () => {
    fetcher.mockImplementationOnce(async () => {
      fixture.api = "https://localhost:3002";
      return { ok: true, status: 200, json: async () => status };
    });
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("cannot retry step-up against a different origin", async () => {
    fetcher.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ error: "step_up_required" }) });
    fixture.stepUp.mockImplementationOnce(async () => { fixture.api = "https://localhost:3002"; return true; });
    await expect(statusRequest()).rejects.toThrow("NATIVE_ARCHIVE_RUNTIME_UNAVAILABLE");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
