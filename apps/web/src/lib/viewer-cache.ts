import type { QueryClient } from "@tanstack/react-query";

// Feed, inbox, settings and other tRPC keys describe the request, not
// the account behind the cookie. Never reuse them across identities.
const viewers = new WeakMap<QueryClient, string | null>();
const listeners = new Set<() => void>();

export function cachedViewer(client: QueryClient) {
  return viewers.get(client);
}

export function subscribeViewer(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setCachedViewer(client: QueryClient, id: string | null) {
  const prior = viewers.get(client);
  if (prior === id) return;
  viewers.set(client, id);
  // No previous principal during initial boot. A refresh of the same
  // account (e.g. editing a profile) must not interrupt active queries.
  if (prior !== undefined) client.clear();
  for (const listener of listeners) listener();
}
