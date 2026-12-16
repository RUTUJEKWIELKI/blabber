import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity, AlertTriangle, CheckCircle2, ExternalLink, RefreshCw } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import SocialAppShell from "@/components/social-app-shell";
import { formatDateTime, formatTime } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { serverOrigin } from "@/lib/share";

export const Route = createFileRoute("/_auth/status")({
  component: StatusPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.status") }] }),
});

type HealthReport = {
  ok: boolean;
  endpoint: string;
  httpStatus: number;
  latencyMs: number;
  checkedAt: Date;
  status?: string;
  version?: string;
  serverTime?: string;
  services?: {
    database?: string;
    redis?: string;
    storage?: string;
    jobs?: string;
    jobsPending?: number;
    jobsFailed?: number;
  };
};

type HealthState =
  | { phase: "loading" }
  | { phase: "ready"; report: HealthReport; refreshing: boolean }
  | { phase: "error"; checkedAt: Date };

function stringField(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
  }
  return undefined;
}

/** Older installations may expose only the root health check. */
async function fetchHealth(signal: AbortSignal): Promise<HealthReport> {
  const origin = serverOrigin();
  const started = performance.now();
  let response = await fetch(`${origin}/health`, { signal, credentials: "include" });
  let endpoint = "/health";
  if (response.status === 404) {
    response = await fetch(`${origin}/`, { signal, credentials: "include" });
    endpoint = "/";
  }
  const latencyMs = Math.round(performance.now() - started);
  const text = await response.text();

  let fields: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") fields = parsed as Record<string, unknown>;
  } catch {
    // Plain-text health response (e.g. "OK"); handled below.
  }

  return {
    ok: response.ok,
    endpoint,
    httpStatus: response.status,
    latencyMs,
    checkedAt: new Date(),
    status: stringField(fields, ["status", "state"])?.toLowerCase() ??
      (/^ok$/i.test(text.trim()) ? "ok" : undefined),
    version: stringField(fields, ["version", "release", "commit"]),
    serverTime: stringField(fields, ["time", "timestamp", "now"]),
    services:
      fields.services && typeof fields.services === "object"
        ? (fields.services as HealthReport["services"])
        : undefined,
  };
}

function publicStatusUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch {
    // A missing or invalid deployment setting leaves the built-in page unchanged.
  }
}

function StatusPage() {
  const { t, language, formatNumber } = useI18n();
  const publicStatus = publicStatusUrl(import.meta.env.VITE_PUBLIC_STATUS_URL);
  const [state, setState] = useState<HealthState>({ phase: "loading" });
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState((previous) =>
      previous.phase === "ready" ? { ...previous, refreshing: true } : { phase: "loading" },
    );
    try {
      const report = await fetchHealth(controller.signal);
      if (!controller.signal.aborted) setState({ phase: "ready", report, refreshing: false });
    } catch {
      if (controller.signal.aborted) return;
      setState({
        phase: "error",
        checkedAt: new Date(),
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => abortRef.current?.abort();
  }, [refresh]);

  const report = state.phase === "ready" ? state.report : null;
  const checking = state.phase === "loading" || (state.phase === "ready" && state.refreshing);
  const serviceValue = (value?: string) => {
    switch (value) {
      case "ok": return t("beta7.statusOk");
      case "degraded": return t("beta7.statusDegraded");
      case "error": return t("beta7.statusError");
      case "not_configured": return t("beta7.statusNotConfigured");
      default: return t("status.notReported");
    }
  };
  const services = report?.services;
  const serviceRows = services ? [
    { label: t("beta7.statusDatabase"), value: services.database },
    { label: t("beta7.statusRedis"), value: services.redis },
    { label: t("beta7.statusStorage"), value: services.storage },
    {
      label: t("beta7.statusJobs"), value: services.jobs,
      detail: services.jobsPending !== undefined && services.jobsFailed !== undefined
        ? t("beta7.statusJobsDetail", {
            pending: formatNumber(services.jobsPending),
            failed: formatNumber(services.jobsFailed),
          })
        : undefined,
    },
  ] : [];
  const serverTime = report?.serverTime && formatDateTime(report.serverTime, language);
  const rows = report ? [
    { label: t("status.server"), value: report.ok ? t("status.reachable") : t("status.respondingError") },
    { label: t("status.version"), value: report.version ?? t("status.notReported") },
    { label: t("status.serverTime"), value: serverTime || t("status.notReported") },
    { label: t("status.endpoint"), value: `${serverOrigin()}${report.endpoint}` },
    { label: t("status.http"), value: String(report.httpStatus) },
  ] : [];
  const summary = report && (
    report.status && (report.ok || report.status === "degraded")
      ? serviceValue(report.status)
      : report.ok ? t("status.reachable") : t("status.respondingError")
  );
  const unhealthy = report && (!report.ok || report.status === "degraded" || report.status === "error");
  const SummaryIcon = unhealthy ? AlertTriangle : report?.status === "ok" ? CheckCircle2 : Activity;

  return (
    <SocialAppShell activePage="status">
      <section className="v3-page min-w-0 space-y-6">
        <header className="space-y-2">
          <section className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="v3-title">{t("nav.status")}</h1>
            <button type="button" onClick={() => void refresh()} disabled={checking}
              className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border bg-card px-4 text-sm font-semibold hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-70">
              <RefreshCw aria-hidden="true" className={checking ? "size-4 motion-safe:animate-spin" : "size-4"} />
              {t("status.refresh")}
            </button>
          </section>
          <p className="v3-subtitle">{t("status.subtitle")}</p>
        </header>

        {state.phase === "loading" ? (
          <p className="text-sm text-muted-foreground" role="status">{t("status.checking")}</p>
        ) : state.phase === "error" ? (
          <section role="alert" className="rounded-2xl border border-destructive/40 bg-destructive/5 p-4">
            <h2 className="v3-section-title">{t("status.unreachable")}</h2>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {t("status.couldNotReach")} {t("status.checkedAt", { time: formatTime(state.checkedAt, language) })}
            </p>
          </section>
        ) : report && (
          <>
            <section role="status" aria-busy={checking} className="rounded-2xl border border-border bg-card p-5">
              <h2 className="v3-section-title flex items-center gap-2">
                <SummaryIcon aria-hidden="true" className={unhealthy ? "size-5 shrink-0 text-destructive" : "size-5 shrink-0 text-primary-text"} />
                {summary}
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground tabular-nums">
                {t("status.checkedAt", { time: formatTime(report.checkedAt, language) })}{" "}
                {t("status.responseTime")}: {t("monitoring.ms", { count: report.latencyMs })}
              </p>
            </section>
            {serviceRows.length > 0 && (
              <section>
                <h2 className="v3-section-title">{t("beta7.statusServices")}</h2>
                <StatusRows rows={serviceRows.map((row) => ({
                  label: row.label, value: serviceValue(row.value),
                  detail: row.detail, error: row.value === "error",
                }))} />
              </section>
            )}
            <section>
              <h2 className="v3-section-title">{t("admin.actionDetails")}</h2>
              <StatusRows rows={rows} />
              {report.endpoint === "/" && (
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  {t("status.noHealthRoute", { health: "/health", root: "GET /" })}
                </p>
              )}
            </section>
          </>
        )}

        <nav className="flex flex-wrap items-center gap-5 border-t border-border pt-3 text-sm font-semibold text-primary-text">
          {publicStatus && (
            <a className="inline-flex min-h-11 items-center gap-2 hover:underline" href={publicStatus}>
              {t("status.publicPage")} <ExternalLink aria-hidden="true" className="size-4" />
            </a>
          )}
          <Link className="inline-flex min-h-11 items-center hover:underline" to="/explore">{t("nav.explore")}</Link>
          <Link className="inline-flex min-h-11 items-center hover:underline" to="/search">{t("nav.search")}</Link>
          <Link className="inline-flex min-h-11 items-center hover:underline" to="/help">{t("beta7.navHelp")}</Link>
        </nav>
      </section>
    </SocialAppShell>
  );
}


function StatusRows({ rows }: {
  rows: Array<{ label: string; value: string; error?: boolean; detail?: string }>;
}) {
  return (
    <dl className="mt-2 grid min-w-0 gap-x-4 text-sm sm:grid-cols-2 sm:gap-x-0">
      {rows.map((row) => (
        <Fragment key={row.label}>
          <dt className="border-t border-border pt-3 text-muted-foreground sm:py-3 sm:pe-3">{row.label}</dt>
          <dd className="min-w-0 pt-1 pb-3 font-medium tabular-nums wrap-anywhere sm:border-t sm:border-border sm:py-3 sm:text-end">
            <bdi className={row.error ? "text-destructive" : undefined}>{row.value}</bdi>
            {row.detail && <small className="block text-xs text-muted-foreground">{row.detail}</small>}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}
