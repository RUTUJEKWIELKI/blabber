import { afterEach, describe, expect, it, vi } from "vitest";

import { queryClient, trpc } from "@/utils/trpc";
import { getSessionCached, leaveViewerSession } from "./auth-client";
import { cachedViewer } from "./viewer-cache";

const auth = vi.hoisted(() => ({
  fetch: vi.fn(),
  signal: () => {},
  emit: (_state: unknown) => {},
}));

vi.mock("better-auth/react", () => ({
  createAuthClient: () => ({
    getSession: auth.fetch,
    $store: {
      listen: (_name: string, handler: () => void) => { auth.signal = handler; },
      atoms: { session: { subscribe: (handler: typeof auth.emit) => { auth.emit = handler; } } },
    },
  }),
}));

const signedIn = (id: string) => ({ data: { user: { id } }, error: null });
const privateKey: readonly unknown[] = trpc.post.list.infiniteQueryOptions(
  { scheduledOnly: true },
  { getNextPageParam: () => undefined },
).queryKey;
const remember = () => queryClient.setQueryData(privateKey, { pages: [{ items: ["previous owner"] }] });

afterEach(() => {
  leaveViewerSession();
  auth.fetch.mockReset();
  vi.restoreAllMocks();
});

describe("viewer-scoped query lifetime", () => {
  it("evicts pending and fresh data before same-tab logout then login as another user", async () => {
    auth.fetch.mockResolvedValueOnce(signedIn("a")).mockResolvedValueOnce(signedIn("b"));
    await getSessionCached();
    remember();
    const pendingKey = ["other-query"];
    let resolve!: (value: string) => void;
    const pending = queryClient.fetchQuery({
      queryKey: pendingKey,
      queryFn: () => new Promise<string>(done => { resolve = done; }),
    }).catch(() => undefined);
    leaveViewerSession();
    expect(queryClient.getQueryData(privateKey)).toBeUndefined();
    expect((await getSessionCached()).data?.user.id).toBe("b");
    resolve("old account response");
    await pending;
    expect(queryClient.getQueryData(pendingKey)).toBeUndefined();
    expect(queryClient.getQueryData(privateKey)).toBeUndefined();
  });

  it("clears once on a direct account switch, not on token or profile refresh", async () => {
    auth.emit(signedIn("a"));
    remember();
    const clear = vi.spyOn(queryClient, "clear");
    auth.signal();
    auth.emit({ ...signedIn("a"), isRefetching: true });
    auth.emit({ data: null, error: new Error("offline") });
    auth.emit(signedIn("a"));
    expect(clear).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(privateKey)).toBeDefined();
    auth.emit(signedIn("b"));
    expect(cachedViewer(queryClient)).toBe("b");
    expect(queryClient.getQueryData(privateKey)).toBeUndefined();
    auth.emit(signedIn("b"));
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("does not restore the old viewer when an earlier session read completes late", async () => {
    auth.emit(signedIn("a"));
    let resolve!: (value: unknown) => void;
    auth.fetch.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const previous = getSessionCached({ force: true });
    auth.emit(signedIn("b"));
    resolve(signedIn("a"));
    expect((await previous).data?.user.id).toBe("b");
    expect(cachedViewer(queryClient)).toBe("b");
  });

  it.each([false, true])("a superseded session check (force=%s) cannot restore a previous owner", async (force) => {
    auth.emit(signedIn("a"));
    remember();
    auth.signal();
    let resolveOlder!: (value: unknown) => void;
    auth.fetch.mockImplementationOnce(() => new Promise(done => { resolveOlder = done; }))
      .mockResolvedValueOnce(signedIn("b"));
    const older = getSessionCached({ force });
    expect((await getSessionCached({ force: true })).data?.user.id).toBe("b");
    expect(queryClient.getQueryData(privateKey)).toBeUndefined();
    queryClient.setQueryData(privateKey, "belongs to B");
    resolveOlder(signedIn("a"));
    expect((await older).data?.user.id).toBe("b");
    expect(cachedViewer(queryClient)).toBe("b");
    expect(queryClient.getQueryData(privateKey)).toBe("belongs to B");
    expect(auth.fetch).toHaveBeenCalledTimes(2);
  });

  it("intent and navigation join a pending forced check instead of reading the former cached owner", async () => {
    auth.emit(signedIn("a"));
    remember();
    let resolve!: (value: unknown) => void;
    auth.fetch.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const refresh = getSessionCached({ force: true });
    const preload = getSessionCached();
    const navigation = getSessionCached();
    resolve(signedIn("b"));
    expect((await Promise.all([refresh, preload, navigation])).map(s => s.data?.user.id))
      .toEqual(["b", "b", "b"]);
    expect(queryClient.getQueryData(privateKey)).toBeUndefined();
    expect(auth.fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the active account's queries when an authoritative check confirms the same owner", async () => {
    auth.emit(signedIn("a"));
    remember();
    const priorData = queryClient.getQueryData(privateKey);
    const clear = vi.spyOn(queryClient, "clear");
    auth.fetch.mockResolvedValueOnce(signedIn("a"));
    await getSessionCached({ force: true });
    await getSessionCached();
    expect(cachedViewer(queryClient)).toBe("a");
    expect(queryClient.getQueryData(privateKey)).toBe(priorData);
    expect(clear).not.toHaveBeenCalled();
    expect(auth.fetch).toHaveBeenCalledTimes(1);
  });

  it("forgets cached data on a confirmed sign-out broadcast, not on a pending session read", async () => {
    auth.emit(signedIn("a"));
    remember();
    auth.emit({ data: null, isPending: true });
    expect(queryClient.getQueryData(privateKey)).toBeDefined();
    auth.emit({ data: null, error: null });
    expect(queryClient.getQueryData(privateKey)).toBeUndefined();
    expect(cachedViewer(queryClient)).toBeNull();
  });
});
