import { randomUUID } from "node:crypto";

import { workerTick } from "@blabber/api/lib/worker";

/**
 * Interval driver for the Etap 1 background worker: scheduled message/post
 * publication, expired cleanup, S3 deletion and Web Push, via the durable
 * Job queue. Safe on several instances at once — claims are atomic
 * (updateMany) in @blabber/api/lib/worker. Set WORKER_DISABLED=true to run
 * a web-only instance; WORKER_INTERVAL_MS overrides the 15s tick.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

export type WorkerHandle = { stop: () => void; tickNow: () => Promise<void> };

export function startWorker(
  db: Db,
  options?: { intervalMs?: number; log?: (message: string) => void },
): WorkerHandle {
  const log = options?.log ?? ((message: string) => console.log(message));
  if (process.env.WORKER_DISABLED === "true") {
    log("worker:disabled");
    return { stop: () => undefined, tickNow: async () => undefined };
  }
  const intervalMs =
    options?.intervalMs ??
    (Number(process.env.WORKER_INTERVAL_MS) > 0 ? Number(process.env.WORKER_INTERVAL_MS) : 15_000);
  const workerId = `server-${randomUUID()}`;
  let running = false;
  let stopped = false;

  const tickNow = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await workerTick(db, { workerId });
    } catch (error) {
      // A missing job/message_meta table (migration pending) or a DB blip
      // must never take the HTTP server down; next tick retries.
      log(`worker:tick-failed ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tickNow(), intervalMs);
  timer.unref?.();
  void tickNow();
  log(`worker:started ${workerId} ${intervalMs}ms`);
  return {
    tickNow,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
