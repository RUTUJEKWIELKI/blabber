// Production admission uses POST to keep identifiers out of URLs, even for
// status reads. This transport is only supplied to read-only operations.
// A signal, an offline hint, or any error can never grant eligibility.
type StatusFetch = (url: URL, init: RequestInit) => Promise<Response>;
class TransientStatusError extends Error {
  readonly code = "unavailable";
  constructor() { super("unavailable"); }
}
const backoff = [125, 300, 750] as const;
const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

function wait(delay:number, signal:AbortSignal):Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve,reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort",abort); resolve(); },delay);
    signal.addEventListener("abort",abort,{once:true});
  });
}

/** One operation budget, including body reads and backoff. At most one
 * transport retry. Only a fully parsed DM redaction can use additional
 * rereads for SKIP LOCKED contention. Never retry server throttling,
 * Retry-After, malformed JSON, invalid status, or a permission error. */
export async function readAdmissionStatus<T>(
  read:(signal:AbortSignal, fetchStatus:StatusFetch)=>Promise<T>,
  caller?:AbortSignal, contended?:(value:T)=>boolean,
):Promise<T> {
  const signal = AbortSignal.any([AbortSignal.timeout(15_000), ...(caller ? [caller] : [])]);
  const fetchStatus:StatusFetch = async (url,init) => {
    let response:Response;
    try { response = await fetch(url,init); }
    catch (error) {
      signal.throwIfAborted();
      if (error instanceof TypeError && !offline()) throw new TransientStatusError();
      throw error;
    }
    if ([502,503,504].includes(response.status) && response.headers?.get("retry-after") == null)
      throw new TransientStatusError();
    return response;
  };
  let transportRetried = false;
  for (let attempt=0;;attempt++) {
    signal.throwIfAborted();
    try {
      const current = await read(signal,fetchStatus);
      signal.throwIfAborted(); // Includes a stale body delivered after an account/room switch.
      if (!contended?.(current) || offline() || attempt === backoff.length) return current;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof TransientStatusError) || transportRetried || offline() || attempt === backoff.length) throw error;
      transportRetried = true;
    }
    await wait(backoff[attempt]!,signal);
    // An offline event during the wait must not launch another request.
    if (offline()) throw new Error("unavailable");
  }
}
