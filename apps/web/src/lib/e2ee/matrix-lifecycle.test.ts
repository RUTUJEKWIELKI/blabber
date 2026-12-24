import { webcrypto } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ createClient: vi.fn(), connectBound: vi.fn(), recoveryClose: vi.fn() }));
vi.mock("matrix-js-sdk", async (importOriginal) => ({...await importOriginal<typeof import("matrix-js-sdk")>(), createClient: fixture.createClient}));
vi.mock("./bound-session", async (importOriginal) => ({...await importOriginal<typeof import("./bound-session")>(), connectBound: fixture.connectBound}));
vi.mock("./recovery", () => ({makeRecovery: () => ({close: fixture.recoveryClose, guard: vi.fn(), cryptoCallbacks: {}})}));

import { openSecureChat } from "./matrix";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});
describe("secure client initialization lifecycle", () => {
  it("retains the single-writer lock until an aborted SDK initialization has actually stopped", async () => {
    let acquired = false;
    let unlock!: () => void;
    const locked = new Promise<void>(resolve => { unlock = resolve; });
    const locks = {request: async (_name: string, _options: unknown, callback: (lock: object|null) => Promise<void>) => {
      if (acquired) return callback(null);
      acquired = true;
      try { await callback({}); } finally { acquired = false; unlock(); }
    }};
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("indexedDB", {});
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("navigator", {...navigator, locks});
    const init = Promise.withResolvers<void>();
    const client = {
      initRustCrypto: vi.fn(() => init.promise), stopClient: vi.fn(), removeAllListeners: vi.fn(),
      http:{abort:vi.fn()}, setAccessToken:vi.fn(), getCrypto:vi.fn(),
    };
    fixture.createClient.mockReturnValue(client);
    fixture.connectBound.mockResolvedValue({
      userId:"@fixture:local.test",deviceId:"INC_12345678-1234-4234-8234-123456789abc",
      deviceBinding:"b".repeat(43),accessToken:"fixture-token",homeserverOrigin:"https://local.test",
    });
    const controller = new AbortController();
    const onClosed = vi.fn();
    const opening = openSecureChat({homeserverUrl:"https://local.test",incommonUserId:"fixture-owner",bound:true,signal:controller.signal,onClosed});
    // Attach the rejection observer before triggering cancellation.
    const rejected = expect(opening).rejects.toThrow("unavailable");
    await vi.waitFor(() => expect(client.initRustCrypto).toHaveBeenCalledOnce());
    controller.abort();
    expect(acquired).toBe(true);
    expect(client.http.abort).toHaveBeenCalled();
    expect(client.setAccessToken).toHaveBeenCalledWith("");
    await expect(openSecureChat({homeserverUrl:"https://local.test",incommonUserId:"fixture-owner",bound:true})).rejects.toThrow("device-busy");
    init.resolve();
    await rejected;
    await locked;
    expect(client.stopClient).toHaveBeenCalledOnce();
    expect(client.getCrypto).not.toHaveBeenCalled();
    expect(acquired).toBe(false);
    expect(onClosed).not.toHaveBeenCalled();
  });
  it("does not initialize the SDK or keep late credentials when enrollment resolves after cancellation", async () => {
    let acquired = false;
    const locks = {request: async (_name: string, _options: unknown, callback: (lock: object|null) => Promise<void>) => {
      if (acquired) return callback(null);
      acquired = true;
      try { await callback({}); } finally { acquired = false; }
    }};
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("indexedDB", {});
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("navigator", {...navigator, locks});
    const enrollment = Promise.withResolvers<{
      userId:string;deviceId:string;deviceBinding:string;accessToken:string;homeserverOrigin:string;
    }>();
    fixture.connectBound.mockReturnValue(enrollment.promise);
    const controller = new AbortController();
    const opening = openSecureChat({homeserverUrl:"https://local.test",incommonUserId:"fixture-owner",bound:true,signal:controller.signal});
    const rejected = expect(opening).rejects.toThrow("unavailable");
    await vi.waitFor(() => expect(fixture.connectBound).toHaveBeenCalledOnce());
    controller.abort();
    const late = {userId:"@fixture:local.test",deviceId:"INC_12345678-1234-4234-8234-123456789abc",deviceBinding:"b".repeat(43),accessToken:"fixture-token",homeserverOrigin:"https://local.test"};
    enrollment.resolve(late);
    await rejected;
    await vi.waitFor(() => expect(acquired).toBe(false));
    expect(fixture.createClient).not.toHaveBeenCalled();
    expect(late.accessToken).toBe("");
    expect(localStorage.length).toBe(0);
  });

});
