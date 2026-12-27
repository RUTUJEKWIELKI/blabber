import { Check, Database, Gauge } from "lucide-react";
import { DocumentLanguagePicker } from "@/components/legal/document-language-picker";
import type { LanguagePreference } from "@/lib/preferences";
import { LegalNavigation } from "@/components/legal/legal-navigation";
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
function Controls({ model, compact = false, documentLanguage }: { model: ReturnType<typeof useChoice>; compact?: boolean; documentLanguage?: LanguagePreference }) {
  const { language } = useI18n();
  const copy = cookieCopy(documentLanguage ?? language);
  return <div className="mt-4 flex flex-wrap gap-2">
    {([false, true] as const).map((allowed) =>
      <button key={String(allowed)} type="button" className={actionClass}
        aria-pressed={compact ? undefined : (model.allowed ?? false) === allowed}
        onClick={() => model.save(allowed)}>{!compact && (model.allowed ?? false) === allowed && <Check size={15} aria-hidden="true" className="me-1.5 shrink-0" />}{allowed ? copy.allow : copy.decline}</button>)}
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
  const model = useChoice(endpoint);
  return <CookieReader key={language} language={language} model={model} />;
}
function CookieReader({ language, model }: { language: LanguagePreference; model: ReturnType<typeof useChoice> }) {
  const [locale, setLocale] = useState(language);
  const copy = cookieCopy(locale);
  return <div className="min-w-0 [overflow-wrap:anywhere]">
    <LegalNavigation current="cookies" language={language} />
    <header className="mb-6 grid items-start gap-5 sm:mb-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
      <h1 lang={locale} dir="auto" className="hyphens-auto text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{copy.title}</h1>
      <DocumentLanguagePicker language={language} requested={locale} locale={locale} onSelect={setLocale} />
    </header>
    <div lang={locale} dir="auto" className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section aria-labelledby="cookie-performance" className="min-w-0 rounded-panel border border-border bg-card p-5 text-card-foreground sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="cookie-performance" className="flex items-start gap-2 text-xl font-semibold tracking-tight"><Gauge size={19} className="mt-1 shrink-0" aria-hidden="true" />{copy.performance}</h2>
          <span role="status" className="rounded-full bg-muted px-3 py-1 text-sm font-medium">{model.url && model.allowed ? copy.on : copy.off}</span>
        </div>
        {model.url ? <>
          <p className="mt-2 max-w-prose leading-7">{copy.description}</p>
          <p className="mt-2 text-sm text-muted-foreground">{copy.recipient}: <bdi className="break-all font-medium text-foreground">{model.url.origin}</bdi></p>
          <Controls model={model} documentLanguage={locale} />
          <p className="mt-4 border-t border-border pt-4 text-sm leading-6 text-muted-foreground">{copy.control}</p>
        </> : <p className="mt-2 leading-7 text-muted-foreground">{copy.unconfigured}</p>}
        {model.failed && <p role="alert" className="mt-3 text-sm">{copy.failure}</p>}
      </section>
      <section aria-labelledby="cookie-storage" className="min-w-0 rounded-panel border border-border p-5 sm:p-6">
        <h2 id="cookie-storage" className="flex items-start gap-2 text-xl font-semibold tracking-tight"><Database size={19} className="mt-1 shrink-0" aria-hidden="true" />{copy.storage}</h2>
        <p className="mt-2 leading-7 text-muted-foreground">{copy.necessary}</p>
        <dl className="mt-4 divide-y divide-border border-t border-border text-sm leading-6">
          {([
            [copy.session, "Cookie", "*session_token"],
            [copy.appearance, "localStorage", "vite-ui-theme · incommon:language"],
            [copy.drafts, "localStorage", "incommon:draft:v2:*"],
            [copy.offline, "CacheStorage", "incommon-shell-*"],
            ...(model.url ? [[copy.preference, "localStorage", "incommon:privacy-choice:v1"]] : []),
          ]).map(([label, storage, key]) => <div key={label} className="grid gap-1 py-3">
            <dt className="font-medium">{label}</dt>
            <dd className="min-w-0 text-muted-foreground"><bdi>{storage}</bdi><code dir="ltr" className="block break-all text-xs leading-5">{key}</code></dd>
          </div>)}
        </dl>
      </section>
    </div>
  </div>;
}
