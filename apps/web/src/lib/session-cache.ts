/**
 * Client-side session cache (request-flood fix).
 *
 * Before this, every navigation paid for `GET /api/auth/get-session`
 * at least twice: the `_auth` route's `beforeLoad` ran uncached on
 * each navigation (and on intent preloads), and SocialAppShell —
 * mounted per route, not once in the layout — fetched it again in an
 * effect on every mount. better-auth's own `useSession` atom only
 * dedupes mounts within ~1 s, and direct `authClient.getSession()`
 * calls bypass it entirely.
 *
 * This cache is the single shared path for imperative session reads:
 * - concurrent callers share one in-flight request;
 * - a signed-in result is reused for `ttlMs` (never past the
 *   session's own `expiresAt`), so navigation/mounts are free;
 * - signed-out and error results are never cached (only deduped
 *   in flight), so a login right after a redirect check is seen
 *   immediately;
 * - `invalidate()` (wired to better-auth's `$sessionSignal`, which
 *   fires on sign-in/out, update-user, revoke, …) drops the cached
 *   value and prevents an older in-flight response from repopulating
 *   it after an account change;
 * - `seed()` lets the `useSession` atom's own fetches refresh the
 *   cache without an extra request.
 *
 * The cache only gates routing/UI. Every tRPC/SSE request is still
 * authorized server-side, so a revoked session fails there at once;
 * the TTL only bounds how long the shell may render before the next
 * navigation re-checks.
 */

export type SessionFetchResult<TData> = {
  data: TData | null;
  error: unknown;
};

export type SessionCache<TData> = {
  get: (options?: { force?: boolean }) => Promise<SessionFetchResult<TData>>;
  invalidate: () => void;
  seed: (data: TData | null) => void;
};

export const SESSION_CACHE_TTL_MS = 60_000;

function sessionExpiresAt(data: unknown): number | null {
  if (typeof data !== "object" || data === null) return null;
  const session = (data as { session?: { expiresAt?: unknown } }).session;
  const raw = session?.expiresAt;
  const time = raw instanceof Date ? raw.getTime() : typeof raw === "string" ? Date.parse(raw) : NaN;
  return Number.isNaN(time) ? null : time;
}

export function createSessionCache<TData>(
  fetchSession: () => Promise<SessionFetchResult<TData>>,
  options: { ttlMs?: number; now?: () => number } = {},
): SessionCache<TData> {
  const ttlMs = options.ttlMs ?? SESSION_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  let cached: { result: SessionFetchResult<TData>; freshUntil: number } | null = null;
  let flight: { generation: number; promise: Promise<SessionFetchResult<TData>> } | null = null;
  let generation = 0;

  const store = (result: SessionFetchResult<TData>) => {
    if (!result.data || result.error) {
      cached = null;
      return;
    }
    const expiresAt = sessionExpiresAt(result.data);
    const freshUntil = Math.min(now() + ttlMs, expiresAt ?? Number.POSITIVE_INFINITY);
    cached = freshUntil > now() ? { result, freshUntil } : null;
  };

  return {
    get({ force = false } = {}) {
      if (!force && cached && now() < cached.freshUntil) {
        return Promise.resolve(cached.result);
      }
      if (!force && flight && flight.generation === generation) {
        return flight.promise;
      }
      const requestGeneration = generation;
      const promise = (async () => {
        try {
          return await fetchSession();
        } catch (error) {
          // Callers expect better-auth's { data, error } shape, never
          // a rejection, so a transport failure becomes an error
          // result instead of crashing beforeLoad differently.
          return { data: null, error };
        }
      })();
      const entry = { generation: requestGeneration, promise };
      flight = entry;
      void promise.then((result) => {
        const isLatest = flight === entry;
        if (isLatest) flight = null;
        // An invalidate()/force() during the flight means this answer
        // may describe the previous account (or predate the forced
        // refresh): hand it to its own awaiters, but never let it
        // become the shared cache.
        if (isLatest && requestGeneration === generation) store(result);
      });
      return promise;
    },
    invalidate() {
      generation += 1;
      cached = null;
      flight = null;
    },
    seed(data) {
      if (data) store({ data, error: null });
      else cached = null;
    },
  };
}
