import { Button } from "@blabber/ui/components/button";
import { useEffect, useRef, useState } from "react";
import { canRetireNativeWorker, retireNativeWorker } from "@/lib/e2ee/native-worker-retirement";
import { useI18n } from "@/lib/i18n";
import { nativeWorkerRetirementCopy } from "@/lib/i18n/native-worker-retirement";

/** No automatic retirement or reload. The cryptographic gate stays closed;
 * only a fresh document that independently passes the runtime probe can
 * mount device setup or decrypt content. */
export function NativeWorkerRetirement({reload = () => window.location.reload()}: {reload?: () => void} = {}) {
  const {language, t} = useI18n();
  const copy = nativeWorkerRetirementCopy(language);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef(false);
  const removing = useRef(false);
  useEffect(() => {
    active.current = true;
    let live = true;
    const inspect = () => void canRetireNativeWorker().then(ok => { if (live) setAvailable(ok); });
    inspect();
    let container: ServiceWorkerContainer | undefined;
    try {
      container = navigator.serviceWorker;
      container?.addEventListener("controllerchange", inspect);
    } catch { /* Runtime remains blocked. Never try to repair an inaccessible browser API. */ }
    return () => {
      active.current = false;
      live = false;
      container?.removeEventListener("controllerchange", inspect);
    };
  }, []);
  async function remove() {
    if (removing.current) return;
    removing.current = true;
    setBusy(true);
    setFailed(false);
    const removed = await retireNativeWorker();
    if (!active.current) return;
    if (removed) {
      // Keep disabled until the explicitly requested reload. No retries,
      // controllerchange-triggered reload, or forced worker activation.
      reload();
    } else {
      removing.current = false;
      setBusy(false);
      setFailed(true);
    }
  }
  if (!available && !failed) return null;
  return <section className="space-y-2 rounded-lg border border-border p-3">
    <p className="text-sm leading-6 text-muted-foreground">{copy.notice}</p>
    {failed && <p role="alert" className="text-sm text-destructive">{copy.failed}</p>}
    {available && <Button type="button" variant="outline" className="min-h-11 max-w-full whitespace-normal text-start" disabled={busy} onClick={() => void remove()}>
      {busy ? t("common.loading") : copy.button}
    </Button>}
  </section>;
}
