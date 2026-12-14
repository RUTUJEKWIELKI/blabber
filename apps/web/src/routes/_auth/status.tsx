import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";

import SocialAppShell from "@/components/social-app-shell";
import { t, useLanguage } from "@/lib/i18n";
import { serverOrigin } from "@/lib/share";

export const Route = createFileRoute("/_auth/status")({
  component: StatusPage,
  head: () => ({ meta: [{ title: "Status | Incommon" }] }),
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
  };
}

function StatusPage() {
  const language = useLanguage();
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
          error instanceof Error && error.message
            ? error.message
            : "The server could not be reached.",
        checkedAt: new Date(),
      });
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => abortRef.current?.abort();
  }, [refresh]);

  const report = state.phase === "ready" ? state.report : null;
  const rows: { label: string; value: string }[] = report
    ? [
        { label: "Server", value: report.ok ? "Reachable" : "Responding with an error" },
        { label: "Status", value: report.status ?? "—" },
        { label: "Version", value: report.version ?? "Not reported" },
        { label: "Database", value: report.database ?? "Not reported" },
        { label: "Server time", value: report.serverTime ?? "Not reported" },
        { label: "Endpoint", value: `${serverOrigin()}${report.endpoint}` },
        { label: "HTTP", value: String(report.httpStatus) },
        { label: "Response time", value: `${report.latencyMs} ms` },
        { label: "Checked", value: report.checkedAt.toLocaleTimeString() },
      ]
    : [];

  return (
    // NOTE for the coordinator: SocialPage has no "status" member yet, so the
    // shell highlights Profile. Add "status" to SocialPage and pass it here.
    <SocialAppShell activePage="status">
      <section className="py-6 sm:py-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          {t(language, "status")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Live check of the incommon server, measured from your browser.
        </p>

        <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
          {state.phase === "loading" ? (
            <p className="px-4 py-6 text-sm text-muted-foreground" role="status">
              Checking the server…
            </p>
          ) : state.phase === "error" ? (
            <div className="px-4 py-6" role="alert">
              <p className="text-sm font-semibold">Server unreachable</p>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {state.message} Checked at {state.checkedAt.toLocaleTimeString()}.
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
            className="inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Refresh
          </button>
          <a
            href="/explore"
            className="inline-flex min-h-11 items-center rounded-control border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t(language, "explore")}
          </a>
          <Link
            to="/search"
            className="inline-flex min-h-11 items-center rounded-control border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {t(language, "search")}
          </Link>
        </div>

        {report && report.endpoint === "/" ? (
          <p className="mt-4 text-xs leading-5 text-muted-foreground">
            The server has no <code>/health</code> route yet, so this check used{" "}
            <code>GET /</code>. Version, database and server time will appear here once{" "}
            <code>/health</code> reports them.
          </p>
        ) : null}
      </section>
    </SocialAppShell>
  );
}
