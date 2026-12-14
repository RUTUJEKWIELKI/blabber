import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import SocialAppShell from "@/components/social-app-shell";
import { formatTime } from "@/lib/format";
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
  database?: string;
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
  | { phase: "ready"; report: HealthReport }
  | { phase: "error"; message: string; checkedAt: Date };

function stringField(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
  }
  return undefined;
}

/**
 * Reads `${server}/health`. The server does not expose that route yet (only
 * `GET /` returning "OK"), so a 404 falls back to `/` and the page reports
 * what it actually measured instead of inventing fields.
 */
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
    status:
      stringField(fields, ["status", "state"]) ??
      (text.trim() && text.trim().length <= 40 ? text.trim() : undefined),
    version: stringField(fields, ["version", "release", "commit"]),
    database: stringField(fields, ["db", "database", "postgres"]),
    serverTime: stringField(fields, ["time", "timestamp", "now", "uptime"]),
    services:
      fields.services && typeof fields.services === "object"
        ? (fields.services as HealthReport["services"])
        : undefined,
  };
}

function StatusPage() {
  const { t, language, formatNumber } = useI18n();
  const [state, setState] = useState<HealthState>({ phase: "loading" });
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState((previous) =>
      previous.phase === "ready" ? previous : { phase: "loading" },
    );
    try {
      const report = await fetchHealth(controller.signal);
      if (!controller.signal.aborted) setState({ phase: "ready", report });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState({
        phase: "error",
        message:
          "status.couldNotReach",
        checkedAt: new Date(),
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => abortRef.current?.abort();
  }, [refresh]);

  const report = state.phase === "ready" ? state.report : null;
  const serviceValue = (value?: string) =>
    value === "ok"
      ? t("beta7.statusOk")
      : value === "error"
        ? t("beta7.statusError")
        : value === "not_configured"
          ? t("beta7.statusNotConfigured")
          : t("status.notReported");
  const serviceRows: { label: string; value: string }[] = report?.services
    ? [
        { label: t("beta7.statusDatabase"), value: serviceValue(report.services.database) },
        { label: t("beta7.statusRedis"), value: serviceValue(report.services.redis) },
        { label: t("beta7.statusStorage"), value: serviceValue(report.services.storage) },
        {
          label: t("beta7.statusJobs"),
          value:
            report.services.jobsPending !== undefined
              ? `${serviceValue(report.services.jobs)} · ${t("beta7.statusJobsDetail", {
                  pending: formatNumber(report.services.jobsPending),
                  failed: formatNumber(report.services.jobsFailed ?? 0),
                })}`
              : serviceValue(report.services.jobs),
        },
      ]
    : [];
  const rows: { label: string; value: string }[] = report
    ? [
        { label: t("status.server"), value: report.ok ? t("status.reachable") : t("status.respondingError") },
        {
          label: t("status.statusLabel"),
          value:
            report.status === "degraded"
              ? t("beta7.statusDegraded")
              : report.status === "ok"
                ? t("beta7.statusOk")
                : (report.status ?? "—"),
        },
        { label: t("status.version"), value: report.version ?? t("status.notReported") },
        ...serviceRows,
        { label: t("status.serverTime"), value: report.serverTime ?? t("status.notReported") },
        { label: t("status.endpoint"), value: `${serverOrigin()}${report.endpoint}` },
        { label: t("status.http"), value: formatNumber(report.httpStatus) },
        { label: t("status.responseTime"), value: `${formatNumber(report.latencyMs)} ms` },
        { label: t("status.checked"), value: formatTime(report.checkedAt, language) },
      ]
    : [];

  return (
    // NOTE for the coordinator: SocialPage has no "status" member yet, so the
    // shell highlights Profile. Add "status" to SocialPage and pass it here.
    <SocialAppShell activePage="status">
      <section className="py-6 sm:py-8">
        <h1 className="text-[21px] leading-7 font-[650] tracking-[-0.01em]">
          {t("nav.status")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("status.subtitle")}
        </p>

        <div className="mt-6 overflow-hidden rounded-2xl border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)]">
          {state.phase === "loading" ? (
            <p className="px-4 py-6 text-sm text-muted-foreground" role="status">
              {t("status.checking")}
            </p>
          ) : state.phase === "error" ? (
            <div className="px-4 py-6" role="alert">
              <p className="text-sm font-semibold">{t("status.unreachable")}</p>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {t("status.couldNotReach")} {t("status.checkedAt", { time: formatTime(state.checkedAt, language) })}
              </p>
            </div>
          ) : (
            <dl>
              {rows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-baseline justify-between gap-4 border-b border-border px-4 py-3 last:border-b-0"
                >
                  <dt className="text-sm text-muted-foreground">{row.label}</dt>
                  <dd className="min-w-0 truncate text-right text-sm font-medium">{row.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("status.refresh")}
          </button>
          <a
            href="/explore"
            className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("nav.explore")}
          </a>
          <Link
            to="/search"
            className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t("nav.search")}
          </Link>
        </div>

        {report && report.endpoint === "/" ? (
          <p className="mt-4 text-xs leading-5 text-muted-foreground">
            {t("status.noHealthRoute", { health: "/health", root: "GET /" })}
          </p>
        ) : null}
      </section>
    </SocialAppShell>
  );
}
