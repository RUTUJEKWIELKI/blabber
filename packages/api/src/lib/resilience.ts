/**
 * RC1 resilience primitives: bounded waits, a small circuit breaker and
 * retry-with-backoff for calls to optional external services
 * (Redis/SMTP/S3/LiveKit/Tenor/LibreTranslate). The rule throughout the
 * backend: a configured-but-down optional service degrades its own
 * feature, it never takes the request (or the process) down with a 500.
 */

export class TimeoutError extends Error {
  readonly code = "TIMEOUT";
  constructor(label: string, ms: number) {
    super(`${label} timed out after ${ms}ms`);
    this.name = "TimeoutError";
  }
}

/** Race a promise against a deadline. The loser keeps running detached. */
export async function withTimeout<T>(
  work: Promise<T> | (() => Promise<T>),
  ms: number,
  label = "operation",
): Promise<T> {
  const promise = typeof work === "function" ? work() : work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** fetch with a hard deadline, merged with any caller signal. */
export async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  return fetchFn(url, { ...init, signal });
}

export class CircuitOpenError extends Error {
  readonly code = "CIRCUIT_OPEN";
  constructor(readonly breaker: string) {
    super(`circuit open: ${breaker}`);
    this.name = "CircuitOpenError";
  }
}

export type BreakerState = "closed" | "open" | "half-open";

/**
 * Consecutive-failure circuit breaker. After `failureThreshold` failures
 * in a row the breaker opens for `resetMs`; then exactly one trial call
 * (half-open) decides whether it closes again. While open, calls fail
 * fast with CircuitOpenError so callers can degrade immediately instead
 * of queueing behind a dead dependency's timeouts.
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt: number | null = null;
  private trialInFlight = false;

  constructor(
    readonly name: string,
    private options: { failureThreshold?: number; resetMs?: number; now?: () => number } = {},
  ) {}

  private get threshold() {
    return this.options.failureThreshold ?? 3;
  }
  private get resetMs() {
    return this.options.resetMs ?? 30_000;
  }
  private now() {
    return this.options.now?.() ?? Date.now();
  }

  state(): BreakerState {
    if (this.openedAt === null) return "closed";
    return this.now() - this.openedAt >= this.resetMs ? "half-open" : "open";
  }

  /** Snapshot for the admin doctor view; no secrets, just counters. */
  snapshot(): { name: string; state: BreakerState; consecutiveFailures: number } {
    return { name: this.name, state: this.state(), consecutiveFailures: this.failures };
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = null;
    this.trialInFlight = false;
  }

  recordFailure(): void {
    this.failures += 1;
    this.trialInFlight = false;
    if (this.failures >= this.threshold) this.openedAt = this.now();
  }

  /** True when a call may proceed (claims the half-open trial slot). */
  tryAcquire(): boolean {
    const state = this.state();
    if (state === "closed") return true;
    if (state === "open") return false;
    if (this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (!this.tryAcquire()) throw new CircuitOpenError(this.name);
    try {
      const result = await work();
      this.recordSuccess();
      return result;
    } catch (error) {
      this.recordFailure();
      throw error;
    }
  }

  /** Run, or return `fallback` on any failure (including open circuit). */
  async runOr<T>(work: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await this.run(work);
    } catch {
      return fallback;
    }
  }
}

const breakers = new Map<string, CircuitBreaker>();

/** Process-wide breaker per dependency name ("redis", "smtp", "s3", ...). */
export function getBreaker(
  name: string,
  options?: { failureThreshold?: number; resetMs?: number },
): CircuitBreaker {
  let breaker = breakers.get(name);
  if (!breaker) {
    breaker = new CircuitBreaker(name, options);
    breakers.set(name, breaker);
  }
  return breaker;
}

export function breakerSnapshots(): Array<ReturnType<CircuitBreaker["snapshot"]>> {
  return [...breakers.values()].map((breaker) => breaker.snapshot());
}

/** Test/shutdown hygiene: forget all shared breakers. */
export function resetBreakers(): void {
  breakers.clear();
}

/**
 * Retry with exponential backoff + jitter. For idempotent reads and
 * connection probes (DB health), not for non-idempotent sends — those go
 * through the durable Job queue instead.
 */
export async function retryWithBackoff<T>(
  work: (attempt: number) => Promise<T>,
  options: {
    attempts?: number;
    baseMs?: number;
    maxMs?: number;
    sleep?: (ms: number) => Promise<void>;
    random?: () => number;
  } = {},
): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseMs = options.baseMs ?? 100;
  const maxMs = options.maxMs ?? 2_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await work(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      const backoff = Math.min(baseMs * 2 ** (attempt - 1), maxMs);
      await sleep(backoff + Math.floor(random() * backoff * 0.25));
    }
  }
  throw lastError;
}
