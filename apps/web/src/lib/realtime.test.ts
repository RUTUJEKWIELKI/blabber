import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindRealtimeViewer, createRealtimeHub, pollIntervalMs, type RealtimeSource } from "./realtime";

class FakeSource implements RealtimeSource {
  onopen: RealtimeSource["onopen"] = null;
  onerror: RealtimeSource["onerror"] = null;
  onmessage: RealtimeSource["onmessage"] = null;
  listeners = new Map<string, ((event: MessageEvent) => void)[]>();
  closed = false;
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.(new Event("open"));
  }
  fail() {
    this.onerror?.(new Event("error"));
  }
  emit(type: string, data: unknown) {
    const event = { data: JSON.stringify(data) } as MessageEvent;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function setup(overrides: { visible?: () => boolean } = {}) {
  const sources: FakeSource[] = [];
  let visibilityListener: (() => void) | null = null;
  const hub = createRealtimeHub({
    url: "http://server/events",
    eventTypes: ["message"],
    createSource: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    isVisible: overrides.visible ?? (() => true),
    onVisibilityChange: (listener) => {
      visibilityListener = listener;
      return () => {
        visibilityListener = null;
      };
    },
    random: () => 0.5, // no jitter: backoff is exactly 1s, 2s, 4s, …
  });
  return { hub, sources, fireVisibility: () => visibilityListener?.() };
}

describe("createRealtimeHub", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shares one connection across subscribers and remounts", () => {
    const { hub, sources } = setup();
    const unsubA = hub.subscribe(() => undefined);
    const unsubB = hub.subscribe(() => undefined);
    expect(sources).toHaveLength(1);
    sources[0]!.open();
    expect(hub.isConnected()).toBe(true);
    // Navigation/StrictMode: everyone unmounts, someone remounts
    // within the grace period — same stream, no reconnect.
    unsubA();
    unsubB();
    vi.advanceTimersByTime(4_000);
    const unsubC = hub.subscribe(() => undefined);
    vi.advanceTimersByTime(10_000);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.closed).toBe(false);
    unsubC();
  });

  it("closes after the grace period once the last listener is gone", () => {
    const { hub, sources } = setup();
    const unsub = hub.subscribe(() => undefined);
    sources[0]!.open();
    unsub();
    vi.advanceTimersByTime(5_000);
    expect(sources[0]!.closed).toBe(true);
    expect(hub.isConnected()).toBe(false);
    // A later subscriber starts a fresh connection.
    hub.subscribe(() => undefined);
    expect(sources).toHaveLength(2);
  });

  it("reconnects with backoff and remounts do not bypass it (reconnect spam)", () => {
    const { hub, sources } = setup();
    const unsub = hub.subscribe(() => undefined);
    sources[0]!.open();
    sources[0]!.fail();
    expect(hub.isConnected()).toBe(false);
    // Shell remounts during the 1 s backoff must not retry early.
    const unsub2 = hub.subscribe(() => undefined);
    unsub();
    vi.advanceTimersByTime(999);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(2);
    // Next failure backs off 2 s.
    sources[1]!.fail();
    vi.advanceTimersByTime(1_999);
    expect(sources).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(3);
    unsub2();
  });

  it("dispatches resync after a reconnect, not on first connect", () => {
    const { hub, sources } = setup();
    const seen: string[] = [];
    hub.subscribe((event) => seen.push(event.type));
    sources[0]!.open();
    expect(seen).toEqual([]);
    sources[0]!.fail();
    vi.advanceTimersByTime(1_000);
    sources[1]!.open();
    expect(seen).toEqual(["resync"]);
    expect(hub.isConnected()).toBe(true);
  });

  it("defers reconnects while the tab is hidden until it is visible", () => {
    let visible = true;
    const { hub, sources, fireVisibility } = setup({ visible: () => visible });
    hub.subscribe(() => undefined);
    sources[0]!.open();
    visible = false;
    sources[0]!.fail();
    vi.advanceTimersByTime(120_000);
    expect(sources).toHaveLength(1);
    visible = true;
    fireVisibility();
    expect(sources).toHaveLength(2);
  });

  it("dedupes event ids and ignores stale sources", () => {
    const { hub, sources } = setup();
    const seen: unknown[] = [];
    hub.subscribe((event) => seen.push(event.id));
    sources[0]!.open();
    sources[0]!.emit("message", { type: "message", id: "e1" });
    sources[0]!.emit("message", { type: "message", id: "e1" });
    expect(seen).toEqual(["e1"]);
    sources[0]!.fail();
    vi.advanceTimersByTime(1_000);
    // The replaced source can no longer dispatch or fail the hub.
    sources[0]!.emit("message", { type: "message", id: "e2" });
    sources[0]!.fail();
    expect(seen).toEqual(["e1"]);
    sources[1]!.open();
    expect(hub.isConnected()).toBe(true);
  });

  it("notifies state subscribers on connect/disconnect", () => {
    const { hub, sources } = setup();
    const states: boolean[] = [];
    const unsubState = hub.subscribeState(() => states.push(hub.isConnected()));
    hub.subscribe(() => undefined);
    sources[0]!.open();
    sources[0]!.fail();
    expect(states).toEqual([true, false]);
    unsubState();
  });
});

describe("verified viewer lifecycle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function session() {
    const transport = setup();
    let owner: string | null = "a";
    let refresh = () => {};
    const stream = bindRealtimeViewer(transport.hub, () => owner, notify => {
      refresh = notify;
      return () => { refresh = () => {}; };
    });
    return { ...transport, stream, setViewer(id: string | null) { owner = id; refresh(); } };
  }

  it("reuses the transport and deduplication history across same-owner navigation", () => {
    const { sources, stream, setViewer } = session();
    const seen = vi.fn();
    const off = stream.subscribe("a", seen);
    sources[0]!.emit("message", { type: "message", id: "one" });
    off();
    vi.advanceTimersByTime(4_999);
    setViewer("a");
    stream.subscribe("a", seen);
    sources[0]!.emit("message", { type: "message", id: "one" });
    expect(sources).toHaveLength(1);
    expect(seen).toHaveBeenCalledOnce();
    stream.dispose();
  });

  it("hard-closes even within grace, clears old event IDs, and ignores late frames", () => {
    const { sources, stream, setViewer, hub } = session();
    const previous = vi.fn(), next = vi.fn();
    const off = stream.subscribe("a", previous);
    const old = sources[0]!;
    old.open();
    old.emit("message", { type: "message", id: "same" });
    off();
    setViewer("b");
    expect(old.closed).toBe(true);
    expect(hub.isConnected()).toBe(false);
    stream.subscribe("a", previous); // late mount from the previous route
    stream.subscribe(undefined, previous);
    expect(sources).toHaveLength(1);
    stream.subscribe("b", next);
    const current = sources[1]!;
    current.open();
    old.emit("message", { type: "message", id: "late" });
    old.fail();
    old.open();
    current.emit("message", { type: "message", id: "same" });
    expect(previous).toHaveBeenCalledOnce();
    expect(next.mock.calls).toEqual([[{ type: "message", id: "same" }]]);
    vi.advanceTimersByTime(60_000);
    expect(hub.isConnected()).toBe(true);
    expect(sources).toHaveLength(2);
    stream.dispose();
  });

  it("cancels the logged-out user's reconnect without reviving stale subscriptions on relogin", () => {
    const { sources, stream, setViewer } = session();
    const seen = vi.fn();
    const staleOff = stream.subscribe("a", seen);
    sources[0]!.fail();
    setViewer(null);
    stream.subscribe("a", seen);
    vi.advanceTimersByTime(60_000);
    expect(sources).toHaveLength(1);
    setViewer("a");
    const fresh = vi.fn();
    stream.subscribe("a", fresh);
    staleOff();
    sources[1]!.emit("message", { type: "message", id: "fresh" });
    expect(fresh).toHaveBeenCalledOnce();
    expect(seen).not.toHaveBeenCalled();
    stream.dispose();
  });

  it("does not deliver the rest of an in-progress dispatch after an account boundary", () => {
    const { sources, stream, setViewer } = session();
    const stale = vi.fn();
    stream.subscribe("a", () => { setViewer("b"); setViewer("a"); });
    stream.subscribe("a", stale);
    sources[0]!.emit("message", { type: "message" });
    expect(stale).not.toHaveBeenCalled();
    stream.dispose();
  });
});

describe("pollIntervalMs", () => {
  it("polls fast only while SSE is down", () => {
    expect(pollIntervalMs(false, 5000, 60_000)).toBe(5000);
    expect(pollIntervalMs(true, 5000, 60_000)).toBe(60_000);
  });
});
