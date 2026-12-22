/**
 * tRPC batch cap (security audit 2026-12-22, item 3): one HTTP
 * request may carry at most this many procedures. The web client's
 * httpBatchLink is configured with the same maxItems, so legitimate
 * page-load batches split instead of failing; the server cap bounds
 * amplification from hand-crafted batches (hundreds of mutations in
 * one request, each still rate-limited individually).
 */
export const TRPC_BATCH_MAX = 50;

/**
 * Procedure count of a tRPC request: the comma-separated path list
 * after /trpc/, or the numeric keys of a batch body, whichever is
 * larger. Non-batch requests count as one.
 */
export function trpcBatchSize(pathname: string, body?: unknown): number {
  const prefix = "/trpc/";
  let fromPath = 1;
  if (pathname.startsWith(prefix)) {
    const list = pathname.slice(prefix.length);
    if (list) fromPath = list.split(",").filter(Boolean).length;
  }
  let fromBody = 1;
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const numericKeys = Object.keys(body).filter((key) => /^\d+$/.test(key));
    if (numericKeys.length > 0) fromBody = numericKeys.length;
  }
  return Math.max(fromPath, fromBody);
}
