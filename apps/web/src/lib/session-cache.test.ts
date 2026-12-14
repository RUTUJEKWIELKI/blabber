import { describe, expect, it, vi } from "vitest";

import { createSessionCache } from "./session-cache";

type Data = { user: { id: string }; session: { expiresAt: string } };
const signedIn = (id = "u1", expiresAt = "2999-01-01T00:00:00Z") => ({
  data: { user: { id }, session: { expiresAt } } as Data,
  error: null,
});

describe("createSessionCache", () => {
  it("dedupes concurrent callers into one fetch (beforeLoad + shell mount)", async () => {
    let resolve!: (value: ReturnType<typeof signedIn>) => void;
    const fetchSession = vi.fn(
      () => new Promise<ReturnType<typeof signedIn>>((r) => (resolve = r)),
    );
    const cache = createSessionCache(fetchSession);
    const a = cache.get();
    const b = cache.get();
    const c = cache.get();
    resolve(signedIn());
    await expect(a).resolves.toEqual(signedIn());
    await expect(b).resolves.toEqual(signedIn());
    await expect(c).resolves.toEqual(signedIn());
    expect(fetchSession).toHaveBeenCalledTimes(1);
  });

  it("serves navigations from cache within the TTL, refetches after", async () => {
    let now = 1_000_000;
    const fetchSession = vi.fn(async () => signedIn());
    const cache = createSessionCache(fetchSession, { ttlMs: 60_000, now: () => now });
    await cache.get();
    now += 59_000;
    await cache.get();
    await cache.get();
    expect(fetchSession).toHaveBeenCalledTimes(1);
    now += 2_000;
    await cache.get();
    expect(fetchSession).toHaveBeenCalledTimes(2);
  });

  it("never serves past the session's own expiry", async () => {
    let now = Date.parse("2026-12-14T23:00:00Z");
    const fetchSession = vi.fn(async () =>
      signedIn("u1", new Date(now + 10_000).toISOString()),
    );
    const cache = createSessionCache(fetchSession, { ttlMs: 60_000, now: () => now });
    await cache.get();
    now += 11_000;
    await cache.get();
    expect(fetchSession).toHaveBeenCalledTimes(2);
  });

  it("does not cache signed-out or error results (login is seen at once)", async () => {
    const fetchSession = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error("down") })
      .mockResolvedValue(signedIn());
    const cache = createSessionCache(fetchSession);
    await cache.get();
    await cache.get();
    await expect(cache.get()).resolves.toEqual(signedIn());
    expect(fetchSession).toHaveBeenCalledTimes(3);
    await cache.get();
    expect(fetchSession).toHaveBeenCalledTimes(3);
  });

  it("invalidate() drops the cache and blocks in-flight repopulation", async () => {
    let resolve!: (value: ReturnType<typeof signedIn>) => void;
    const fetchSession = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<ReturnType<typeof signedIn>>((r) => (resolve = r)),
      )
      .mockResolvedValue(signedIn("u2"));
    const cache = createSessionCache(fetchSession);
    const pending = cache.get();
    cache.invalidate(); // e.g. sign-out while beforeLoad was in flight
    resolve(signedIn("u1"));
    await expect(pending).resolves.toEqual(signedIn("u1"));
    // Next read must fetch fresh, not serve the previous account.
    await expect(cache.get()).resolves.toEqual(signedIn("u2"));
    expect(fetchSession).toHaveBeenCalledTimes(2);
  });

  it("force refreshes and a slow older flight cannot overwrite it", async () => {
    let resolveSlow!: (value: ReturnType<typeof signedIn>) => void;
    const fetchSession = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<ReturnType<typeof signedIn>>((r) => (resolveSlow = r)),
      )
      .mockResolvedValue(signedIn("fresh"));
    const cache = createSessionCache(fetchSession);
    const slow = cache.get();
    await expect(cache.get({ force: true })).resolves.toEqual(signedIn("fresh"));
    resolveSlow(signedIn("stale"));
    await slow;
    await expect(cache.get()).resolves.toEqual(signedIn("fresh"));
    expect(fetchSession).toHaveBeenCalledTimes(2);
  });

  it("seed() mirrors the useSession atom without a fetch; seed(null) clears", async () => {
    const fetchSession = vi.fn(async () => signedIn("fetched"));
    const cache = createSessionCache(fetchSession);
    cache.seed(signedIn().data);
    await expect(cache.get()).resolves.toEqual(signedIn());
    expect(fetchSession).not.toHaveBeenCalled();
    cache.seed(null);
    await expect(cache.get()).resolves.toEqual(signedIn("fetched"));
    expect(fetchSession).toHaveBeenCalledTimes(1);
  });

  it("turns a rejected fetch into an error result, not a throw", async () => {
    const cache = createSessionCache(async () => {
      throw new Error("network");
    });
    const result = await cache.get();
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(Error);
  });
});
