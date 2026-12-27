import { WifiOff } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeConnectionCopy } from "@/lib/i18n/native-connection";

function subscribe(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

// A browser hint for presentation/scheduling only. "Online" never admits a
// device, sets a delivery receipt, sends a draft or establishes trust.
export const useNativeOnline = () =>
  useSyncExternalStore(subscribe, () => navigator.onLine !== false, () => true);

export function NativeOfflineNotice() {
  const online = useNativeOnline();
  const { language } = useI18n();
  if (online) return null;
  return <p role="status" className="flex shrink-0 items-start gap-2 rounded-xl border border-border bg-muted px-3 py-2 text-sm leading-relaxed text-foreground [overflow-wrap:anywhere]">
    <WifiOff aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
    {nativeConnectionCopy(language, "offline")}
  </p>;
}

// Normal short transitions should not flash a warning. A new room/owner
// starts its own timer; cleanup also handles unmounts and completed requests.
export function useSlowNativeRead(pendingScope: string | null) {
  const [delayedScope, setDelayedScope] = useState<string | null>(null);
  useEffect(() => {
    setDelayedScope(null);
    if (pendingScope === null) return;
    const timeout = window.setTimeout(() => setDelayedScope(pendingScope), 6_000);
    return () => window.clearTimeout(timeout);
  }, [pendingScope]);
  return pendingScope !== null && delayedScope === pendingScope;
}
