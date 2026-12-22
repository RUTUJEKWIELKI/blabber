import { randomUUID } from "node:crypto";

import Redis from "ioredis";
import { safeErrorSummary } from "./error-sanitize";

/**
 * Optional Redis pub/sub for the realtime bus (Etap 1). Without REDIS_URL
 * nothing here connects and the bus stays in-memory (single instance).
 * With it, every instance publishes its events to one channel and delivers
 * events from other instances to its local SSE connections; duplicates
 * (own echo + redelivery) are dropped by event id.
 */

export const REALTIME_CHANNEL = "incommon:realtime";

export function readRedisUrl(env: Record<string, string | undefined> = process.env): string | null {
  const url = env.REDIS_URL?.trim();
  return url ? url : null;
}

/**
 * Some hosted Redis endpoints (Layerbase/SpinDB) route connections by TLS
 * SNI and close sockets that arrive without a servername; ioredis does not
 * derive one from a rediss:// URL on its own. Return `tls.servername` set
 * to the URL host for rediss:// URLs, undefined otherwise.
 */
export function redisTlsOptions(url: string): { servername: string } | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "rediss:" ? { servername: parsed.hostname } : undefined;
  } catch {
    return undefined;
  }
}

export type RealtimeEnvelope = {
  /** Unique event id for deduplication. */
  id: string;
  /** Publishing instance id (own echoes are ignored). */
  origin: string;
  userIds: string[];
  event: unknown;
};

export function encodeEnvelope(envelope: RealtimeEnvelope): string {
  return JSON.stringify(envelope);
}

/** Parse a channel message; returns null for anything malformed. */
export function decodeEnvelope(raw: string): RealtimeEnvelope | null {
  try {
    const parsed = JSON.parse(raw) as Partial<RealtimeEnvelope>;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.origin !== "string" ||
      !Array.isArray(parsed.userIds) ||
      !parsed.userIds.every((id) => typeof id === "string") ||
      typeof parsed.event !== "object" ||
      parsed.event === null
    ) {
      return null;
    }
    return parsed as RealtimeEnvelope;
  } catch {
    return null;
  }
}

/**
 * Bounded TTL set of seen event ids. `check` returns true the first time
 * an id is seen (deliver), false for duplicates within the TTL.
 */
export class EventDeduper {
  private seen = new Map<string, number>();

  constructor(
    private ttlMs = 5 * 60_000,
    private maxEntries = 5000,
  ) {}

  check(id: string, now: number = Date.now()): boolean {
    const seenAt = this.seen.get(id);
    if (seenAt !== undefined && now - seenAt < this.ttlMs) return false;
    this.seen.set(id, now);
    if (this.seen.size > this.maxEntries) {
      for (const [key, at] of this.seen) {
        if (now - at >= this.ttlMs || this.seen.size > this.maxEntries) this.seen.delete(key);
        if (this.seen.size <= this.maxEntries) break;
      }
    }
    return true;
  }
}

export type RedisBus = {
  origin: string;
  publish: (userIds: string[], event: unknown, id?: string) => void;
  close: () => Promise<void>;
};

/**
 * Connect a publisher+subscriber pair. Connection errors are logged, never
 * thrown into mutations: if Redis is down the instance degrades to local
 * delivery + client polling, exactly like the in-memory bus.
 */
export function createRedisBus(options: {
  url: string;
  channel?: string;
  onEnvelope: (envelope: RealtimeEnvelope) => void;
  log?: (message: string, error?: unknown) => void;
}): RedisBus {
  const channel = options.channel ?? REALTIME_CHANNEL;
  const origin = randomUUID();
  // Redis errors can embed the connection URL (with password): log the
  // class/code only.
  const log =
    options.log ??
    ((message, error) => console.error(message, error ? safeErrorSummary(error) : ""));
  const tls = redisTlsOptions(options.url);
  const clientOptions = {
    ...(tls ? { tls } : {}),
    lazyConnect: true,
    // RC1: never queue commands behind a dead Redis — publish fails
    // fast and the instance degrades to local delivery + polling.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 1_000,
    commandTimeout: 1_000,
    retryStrategy: (times: number) => Math.min(times * 500, 10_000),
  } as const;
  const publisher = new Redis(options.url, clientOptions);
  // Own the one SUBSCRIBE per ready socket; otherwise ioredis can replay
  // both the previous subscription and an unacknowledged SUBSCRIBE itself.
  const subscriber = new Redis(options.url, {
    ...clientOptions, autoResubscribe: false, autoResendUnfulfilledCommands: false,
  });
  publisher.on("error", (error) => log("redis publisher error", error));
  subscriber.on("error", (error) => log("redis subscriber error", error));
  const handleMessage = (receivedChannel: string, raw: string) => {
    if (receivedChannel !== channel) return;
    const envelope = decodeEnvelope(raw);
    if (envelope && envelope.origin !== origin) options.onEnvelope(envelope);
  };
  subscriber.on("message", handleMessage);
  // connect() only reports the first attempt, even if the client's retry
  // loop later reaches Redis. Keep subscription setup on the ready event.
  const subscribeOnReady = () => {
    void subscriber.subscribe(channel).catch((error) => log("redis subscribe failed", error));
  };
  subscriber.on("ready", subscribeOnReady);
  void subscriber.connect().catch((error) => log("redis subscriber connect failed", error));
  void publisher.connect().catch((error) => log("redis connect failed", error));

  return {
    origin,
    publish(userIds, event, id = randomUUID()) {
      const envelope: RealtimeEnvelope = { id, origin, userIds, event };
      publisher.publish(channel, encodeEnvelope(envelope)).catch((error) => {
        log("redis publish failed", error);
      });
    },
    async close() {
      subscriber.off("ready", subscribeOnReady);
      subscriber.off("message", handleMessage);
      publisher.disconnect();
      subscriber.disconnect();
    },
  };
}
