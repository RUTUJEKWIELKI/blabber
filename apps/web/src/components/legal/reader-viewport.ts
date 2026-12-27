import { useCallback, useSyncExternalStore } from "react";

const serverSnapshot = () => false;
// Match the responsive layout without maintaining UA or locale special cases.
export function useReaderViewport(query: string) {
  const snapshot = useCallback(() => window.matchMedia?.(query)?.matches ?? false, [query]);
  const subscribe = useCallback((notify: () => void) => {
    const match = window.matchMedia?.(query);
    match?.addEventListener?.("change", notify);
    return () => match?.removeEventListener?.("change", notify);
  }, [query]);
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
