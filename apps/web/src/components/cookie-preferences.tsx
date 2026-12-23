import { useRouterState } from "@tanstack/react-router";
import { useCallback, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import { cookieCopy } from "@/lib/i18n/cookie-copy";
import { measurementEndpoint, readPrivacyChoice, restrictedMeasurementRoute, subscribePrivacyChoice, writePrivacyChoice } from "@/lib/privacy-choice";

const actionClass = "inline-flex min-h-11 items-center justify-center rounded-control border border-border bg-background px-4 py-2 text-center text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-muted";

function useChoice(endpoint?: string) {
  const url = measurementEndpoint(endpoint);
  const scope = url?.href;
  const subscribe = useCallback((update: () => void) =>
    scope ? subscribePrivacyChoice(scope, update) : () => {}, [scope]);
  const snapshot = useCallback(() => scope ? readPrivacyChoice(scope)?.allowed ?? null : null, [scope]);
  const allowed = useSyncExternalStore(subscribe, snapshot, () => null);
  const [failed, setFailed] = useState(false);
  return { url, allowed, failed, save: (next: boolean) => { if (scope) setFailed(!writePrivacyChoice(scope, next)); } };
}
function Controls({ model, compact = false }: { model: ReturnType<typeof useChoice>; compact?: boolean }) {
  const { language } = useI18n();
  const copy = cookieCopy(language);
  return <div className="mt-4 flex flex-wrap gap-2">
    {([false, true] as const).map((allowed) =>
      <button key={String(allowed)} type="button" className={actionClass}
        aria-pressed={compact ? undefined : (model.allowed ?? false) === allowed}
        onClick={() => model.save(allowed)}>{allowed ? copy.allow : copy.decline}</button>)}
    {compact && <a className="inline-flex min-h-11 items-center px-2 text-sm text-primary-text underline underline-offset-4" href="/cookies">{copy.title}</a>}
  </div>;
}

/** Nonmodal and in the document flow: never covers consent, auth or the mobile composer. */
export function CookieNotice({ endpoint = import.meta.env.VITE_WEB_VITALS_ENDPOINT }: { endpoint?: string }) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const { language } = useI18n();
  const copy = cookieCopy(language);
  const model = useChoice(endpoint);
  if (!model.url || restrictedMeasurementRoute(path) || (model.allowed !== null && !model.failed)) return null;
  return <aside aria-label={copy.performance} className="border-b border-border bg-card px-4 py-4 text-card-foreground">
    <div className="mx-auto max-w-3xl">
      <h2 className="font-semibold">{copy.performance}</h2>
      <p className="mt-1 text-sm leading-6">{copy.description}</p>
      <p className="text-sm text-muted-foreground">{copy.recipient}: <bdi className="break-all">{model.url.origin}</bdi></p>
      <Controls compact model={model} />
      {model.failed && <p role="status" className="mt-2 text-sm">{copy.failure}</p>}
    </div>
  </aside>;
}

export function CookiePreferences({ endpoint = import.meta.env.VITE_WEB_VITALS_ENDPOINT }: { endpoint?: string }) {
  const { language } = useI18n();
  const copy = cookieCopy(language);
  const model = useChoice(endpoint);
  return <div className="space-y-7">
    <h1 className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">{copy.title}</h1>
    <section className="border-b border-border pb-6">
      <h2 className="text-lg font-semibold">{copy.storage}</h2>
      <p className="mt-2 max-w-prose leading-7 text-muted-foreground">{copy.necessary}</p>
      <dl className="mt-4 divide-y divide-border border-y border-border text-sm leading-6">
        {([
          [copy.session, "Cookie", "*session_token"],
          [copy.appearance, "localStorage", "vite-ui-theme · incommon:language"],
          [copy.drafts, "localStorage", "incommon:draft:v2:*"],
          [copy.offline, "CacheStorage", "incommon-shell-*"],
          ...(model.url ? [[copy.preference, "localStorage", "incommon:privacy-choice:v1"]] : []),
        ]).map(([label, storage, key]) => <div key={label} className="grid gap-1 py-3 sm:grid-cols-2 sm:gap-4">
          <dt className="font-medium">{label}</dt>
          <dd className="min-w-0 text-muted-foreground"><span>{storage}</span><code dir="ltr" className="block break-all text-xs leading-5">{key}</code></dd>
        </div>)}
      </dl>
    </section>
    <section aria-labelledby="cookie-performance" className="rounded-panel border border-border bg-card p-5 text-card-foreground sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="cookie-performance" className="text-lg font-semibold">{copy.performance}</h2>
        <span role="status" className="rounded-full bg-muted px-3 py-1 text-sm font-medium">{model.url && model.allowed ? copy.on : copy.off}</span>
      </div>
      {model.url ? <>
        <p className="mt-2 max-w-prose leading-7">{copy.description}</p>
        <p className="mt-2 text-sm text-muted-foreground">{copy.recipient}: <bdi className="break-all font-medium text-foreground">{model.url.origin}</bdi></p>
        <Controls model={model} />
        <p className="mt-4 border-t border-border pt-4 text-sm leading-6 text-muted-foreground">{copy.control}</p>
      </> : <p className="mt-2 leading-7 text-muted-foreground">{copy.unconfigured}</p>}
      {model.failed && <p role="alert" className="mt-3 text-sm">{copy.failure}</p>}
    </section>
  </div>;
}
