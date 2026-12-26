/**
 * Single shared SSE channel for the whole app (request-flood fix).
 *
 * Extracted from chat-api so the lifecycle is unit-testable with a
 * fake EventSource. One hub = at most one connection, no matter how
 * many components subscribe or how often they remount:
 *
 * - subscribers share the connection; the last unsubscribe closes it
 *   after a grace period, so navigation/StrictMode remounts (the
 *   subscriber may mount per route) reuse the same stream instead of
 *   reconnecting;
 * - reconnects use exponential backoff with jitter
 *   (`reconnectDelayMs`, 1 s → 30 s cap) and — unlike before — a new
 *   subscriber mounting during the backoff window does NOT bypass
 *   the timer. That bypass was the `/events` reconnect spam: every
 *   navigation remounted the shell, which immediately retried a
 *   failing stream;
 * - no connection attempts while the tab is hidden: a reconnect (or
 *   first connect) that comes due in a hidden tab is deferred until
 *   the tab is visible again. An already-open stream is left alone;
 * - duplicate event ids are dropped, stale sources (already replaced
 *   or closed) cannot dispatch or trigger reconnects;
 * - `isConnected`/`subscribeState` expose stream health so polling
 *   queries can slow down while SSE is delivering and only fall back
 *   to fast polling when it is not.
 */

import { reconnectDelayMs } from "./chat-sync";

export type RealtimeEvent = {
  type: string;
  id?: unknown;
  [key: string]: unknown;
};

export type RealtimeSource = {
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  addEventListener: (type: string, listener: (event: MessageEvent) => void) => void;
  close: () => void;
};

export type RealtimeHub = {
  reset: () => void;
  subscribe: (listener: (event: RealtimeEvent) => void) => () => void;
  isConnected: () => boolean;
  subscribeState: (listener: () => void) => () => void;
};

export type RealtimeHubOptions = {
  url: string;
  eventTypes: readonly string[];
  /** Injectable for tests; defaults to the browser EventSource. */
  createSource?: (url: string) => RealtimeSource;
  /** Injectable for tests; defaults to document visibility. */
  isVisible?: () => boolean;
  onVisibilityChange?: (listener: () => void) => () => void;
  closeGraceMs?: number;
  random?: () => number;
};

const DEFAULT_CLOSE_GRACE_MS = 5000;

function defaultCreateSource(url: string): RealtimeSource {
  return new EventSource(url, { withCredentials: true }) as unknown as RealtimeSource;
}

function defaultIsVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

function defaultOnVisibilityChange(listener: () => void): () => void {
  if (typeof document === "undefined") return () => undefined;
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

export function createRealtimeHub(options: RealtimeHubOptions): RealtimeHub {
  const createSource = options.createSource ?? defaultCreateSource;
  const isVisible = options.isVisible ?? defaultIsVisible;
  const onVisibilityChange = options.onVisibilityChange ?? defaultOnVisibilityChange;
  const closeGraceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;

  const listeners = new Set<(event: RealtimeEvent) => void>();
  const stateListeners = new Set<() => void>();
  const seenEventIds = new Set<string>();
  let source: RealtimeSource | null = null;
  let connected = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let connectDeferredUntilVisible = false;
  let stopVisibilityWatch: (() => void) | null = null;

  const notifyState = () => {
    for (const listener of [...stateListeners]) listener();
  };

  const setConnected = (next: boolean) => {
    if (connected === next) return;
    connected = next;
    notifyState();
  };

  const dispatch = (event: RealtimeEvent) => {
    const id = typeof event.id === "string" ? event.id : null;
    if (id) {
      if (seenEventIds.has(id)) return;
      seenEventIds.add(id);
      if (seenEventIds.size > 1000) {
        const oldest = seenEventIds.values().next().value;
        if (oldest) seenEventIds.delete(oldest);
      }
    }
    for (const listener of [...listeners]) listener(event);
  };

  const watchVisibility = () => {
    if (stopVisibilityWatch) return;
    stopVisibilityWatch = onVisibilityChange(() => {
      if (!isVisible() || !connectDeferredUntilVisible) return;
      connectDeferredUntilVisible = false;
      ensureSource();
    });
  };

  const scheduleReconnect = () => {
    if (reconnectTimer !== null || listeners.size === 0) return;
    if (!isVisible()) {
      connectDeferredUntilVisible = true;
      watchVisibility();
      return;
    }
    const delay = reconnectDelayMs(reconnectAttempt, options.random);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      ensureSource();
    }, delay);
  };

  function ensureSource() {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    // Respect a pending backoff: remounting subscribers must not
    // turn navigation into an immediate reconnect attempt.
    if (source || reconnectTimer !== null || listeners.size === 0) return;
    if (typeof window === "undefined" && !options.createSource) return;
    if (!isVisible()) {
      connectDeferredUntilVisible = true;
      watchVisibility();
      return;
    }
    let created: RealtimeSource;
    try {
      created = createSource(options.url);
    } catch {
      scheduleReconnect();
      return;
    }
    source = created;
    const handleMessage = (raw: MessageEvent) => {
      if (source !== created) return;
      try {
        const event = JSON.parse(raw.data as string) as RealtimeEvent;
        if (event && typeof event.type === "string") dispatch(event);
      } catch {
        // Non-JSON keepalive frames are ignored; polling covers gaps.
      }
    };
    created.onmessage = handleMessage;
    for (const type of options.eventTypes) {
      created.addEventListener(type, handleMessage);
    }
    created.onopen = () => {
      if (source !== created) return;
      const wasReconnect = reconnectAttempt > 0;
      reconnectAttempt = 0;
      setConnected(true);
      // After a drop, events may have been missed: listeners refetch.
      if (wasReconnect) dispatch({ type: "resync" });
    };
    created.onerror = () => {
      if (source !== created) return;
      // Own reconnect with exponential backoff (EventSource's built-in
      // retry has no backoff control and no resync signal).
      created.close();
      source = null;
      setConnected(false);
      scheduleReconnect();
    };
  }

  const closeNow = () => {
    closeTimer = null;
    if (listeners.size > 0) return;
    source?.close();
    source = null;
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    connectDeferredUntilVisible = false;
    reconnectAttempt = 0;
    setConnected(false);
    stopVisibilityWatch?.();
    stopVisibilityWatch = null;
  };

  return {
    reset() {
      // The cookie now belongs to a different principal. The grace period,
      // backoff and dedupe history apply only within a single account.
      listeners.clear();
      seenEventIds.clear();
      if (closeTimer !== null) clearTimeout(closeTimer);
      closeNow();
    },
    subscribe(listener) {
      listeners.add(listener);
      ensureSource();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        if (!listeners.delete(listener)) return;
        // Last listener gone (e.g. logout): stop reconnecting forever.
        // The grace period covers remounts during navigation and
        // StrictMode's mount-unmount-mount cycle.
        if (listeners.size === 0 && closeTimer === null) {
          closeTimer = setTimeout(closeNow, closeGraceMs);
        }
      };
    },
    isConnected: () => connected,
    subscribeState(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
  };
}

/** Bind the transport to the verified session, not to route component lifetimes. */
export function bindRealtimeViewer(
  hub: RealtimeHub,
  readOwner: () => string | null | undefined,
  watchOwner: (notify: () => void) => () => void,
) {
  let owner: string | null | undefined;
  let revision = 0;
  const sync = () => {
    const next = readOwner();
    if (owner !== next) {
      owner = next;
      revision++;
      hub.reset();
    }
  };
  const unwatch = watchOwner(sync);
  return {
    subscribe(expectedOwner: string | undefined, callback: (event: RealtimeEvent) => void) {
      sync();
      if (!expectedOwner || owner !== expectedOwner) return () => {};
      const at = revision;
      return hub.subscribe(event => {
        // Even a dispatch already in progress cannot cross a logout or a
        // change back to an earlier account.
        if (at === revision && readOwner() === expectedOwner) callback(event);
      });
    },
    dispose() {
      unwatch();
      revision++;
      hub.reset();
    },
  };
}

/**
 * Polling interval for a query that SSE keeps fresh: fast only as a
 * fallback while the stream is down, slow safety-net otherwise.
 * (React Query already pauses interval refetches in hidden tabs —
 * `refetchIntervalInBackground` stays false everywhere.)
 */
export function pollIntervalMs(connected: boolean, fallbackMs: number, connectedMs: number): number {
  return connected ? connectedMs : fallbackMs;
}
