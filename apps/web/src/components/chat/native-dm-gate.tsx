import { NativeWorkerRetirement } from "./native-worker-retirement";
import { lazy, Suspense, useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeDmCopy } from "@/lib/i18n/native-dm";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { nativeDmEnabled, nativeHostedBuild } from "@/lib/e2ee/native-dm-config";
import { pilotRuntimeAvailable } from "@/lib/e2ee/pilot-config";
const NativeDmPanel =
  import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT !== "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT !== "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT !== "true"
    ? lazy(() =>
        import("./native-dm-panel").then((m) => ({ default: m.NativeDmPanel })),
      )
    : null;
type Props = { ownerId?: string; conversationId?: string | null };
export function NativeDmGate(props: Props) {
  return (
    <RuntimeGate
      key={JSON.stringify([props.ownerId, props.conversationId])}
      {...props}
    />
  );
}
function RuntimeGate({ ownerId, conversationId }: Props) {
  const { language } = useI18n();
  const copy = nativeDmCopy(language);
  const inbox = secureInboxCopy(language);
  const ordinary = secureContinuationCopy(language);
  const enabled = !nativeHostedBuild && nativeDmEnabled() && !!ownerId && !!conversationId;
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) return;
    setAvailable(null);
    let active = true, invalidated = false;
    const changed = () => {
      invalidated = true;
      if (active) setAvailable(false);
    };
    let worker: ServiceWorkerContainer;
    try {
      worker = navigator.serviceWorker;
      if (!worker) {
        changed();
        return;
      }
    } catch {
      changed();
      return;
    }
    worker.addEventListener("controllerchange", changed);
    void pilotRuntimeAvailable().then((ok) => {
      if (active) setAvailable(ok && !invalidated && !worker.controller);
    }, changed);
    return () => {
      active = false;
      worker.removeEventListener("controllerchange", changed);
    };
  }, [enabled, ownerId, conversationId]);
  return (
    <main className="mx-auto min-h-dvh max-w-2xl space-y-4 p-4 sm:p-6">
      <a
        href={
          conversationId
            ? "/messages/" + encodeURIComponent(conversationId)
            : "/messages"
        }
        className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm text-primary-text"
      >
        {ordinary.back}
      </a>
      <header className="space-y-2">
        <h1 className="text-xl font-semibold">{copy.title}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {copy.boundary}
        </p>
      </header>
      {enabled && available && ownerId && conversationId && NativeDmPanel ? (
        <Suspense fallback={<p role="status">{inbox.checking}</p>}>
          <NativeDmPanel
            key={ownerId + "|" + conversationId}
            ownerId={ownerId}
            conversationId={conversationId}
          />
        </Suspense>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {enabled && available === null
            ? inbox.checking
            : inbox.runtimeBlocked}
        </p>
      )}
      {enabled && available === false && <NativeWorkerRetirement />}
    </main>
  );
}
