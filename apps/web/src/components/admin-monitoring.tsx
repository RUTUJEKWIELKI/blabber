import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import {
  EmptyLine,
  LoadingLine,
  SectionTitle,
  Stat,
  RecordCell,
  TableWrap,
  errorSourceLabel,
  formatBytes,
  panelCls,
  tdCls,
  thCls,
  useAdminInvalidate,
} from "@/components/admin/shared";
import { formatDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { nativeEncryptionMonitoringCopy } from "@/lib/i18n/native-encryption-monitoring";
import {
  monitoringRefetchInterval,
  monitoringRetryDelay,
  monitoringShouldRetry,
} from "@/lib/monitoring-polling";
import { trpc } from "@/utils/trpc";

/**
 * Admin monitoring tab (RC1, docs/rc1-seed-monitoring.md). One
 * monitoring.overview query: service probes, API timings, realtime,
 * storage, job queue (with retry), errors, migrations, backups,
 * deploys, integrations, config diagnostics and version. Admin-only
 * server-side ("system.view"); the tab is hidden without it.
 */

type ServiceStatus = "ok" | "degraded" | "not-configured";

const SERVICE_LABELS: Record<string, MessageKey> = {
  database: "monitoring.serviceDatabase",
  redis: "monitoring.serviceRedis",
  storage: "monitoring.serviceStorage",
  smtp: "monitoring.serviceSmtp",
  livekit: "monitoring.serviceLivekit",
};

const INTEGRATION_LABELS: Record<string, MessageKey> = {
  push: "monitoring.integrationPush",
  gif: "monitoring.integrationGif",
  translation: "monitoring.integrationTranslation",
  turn: "monitoring.integrationTurn",
};

const GROUP_LABELS: Record<string, MessageKey> = {
  core: "monitoring.groupCore",
  database: "monitoring.groupDatabase",
  storage: "monitoring.groupStorage",
  mail: "monitoring.groupMail",
  realtime: "monitoring.groupRealtime",
  integrations: "monitoring.groupIntegrations",
  ops: "monitoring.groupOps",
};

function StatusPill({ status }: { status: ServiceStatus }) {
  const { t } = useI18n();
  const label =
    status === "ok"
      ? t("monitoring.statusOk")
      : status === "degraded"
        ? t("monitoring.statusDegraded")
        : t("monitoring.statusNotConfigured");
  const cls =
    status === "ok"
      ? "border-primary/40 bg-primary/10 text-primary-text"
      : status === "degraded"
        ? "border-destructive/40 bg-destructive/5 text-destructive"
        : "border-border bg-muted text-muted-foreground";
  return (
    <span
      className={`inline-flex items-center rounded-xl border px-2 py-0.5 text-xs font-semibold ${cls}`}
    >
      {label}
    </span>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-2 last:border-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export function AdminMonitoringTab() {
  const { t, tError, formatNumber, language } = useI18n();
  const invalidate = useAdminInvalidate();
  const [autoRefresh, setAutoRefresh] = useState(false);
  const query = useQuery({
    ...trpc.monitoring.overview.queryOptions(),
    // Backoff instead of hammering a failing endpoint (lib/monitoring-polling):
    // two retries at 5s/10s, then stop; auto-refresh doubles its interval
    // after errors (cap 5 min) and window focus does not refetch an
    // errored query. Manual refresh below always works.
    retry: monitoringShouldRetry,
    retryDelay: monitoringRetryDelay,
    refetchInterval: (q) =>
      monitoringRefetchInterval(
        autoRefresh,
        q.state.fetchFailureCount,
        q.state.status === "error",
      ),
    refetchOnWindowFocus: (q) => q.state.status !== "error",
  });
  const retryJob = useMutation(
    trpc.monitoring.retryJob.mutationOptions({
      onSuccess: async () => {
        toast.success(t("monitoring.jobsRetried", { count: formatNumber(1) }));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const retryAll = useMutation(
    trpc.monitoring.retryFailedJobs.mutationOptions({
      onSuccess: async (result) => {
        toast.success(t("monitoring.jobsRetried", { count: formatNumber(result.retried) }));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  if (query.isPending) return <LoadingLine />;
  if (!query.data) {
    return (
      <section className={panelCls}>
        <SectionTitle>{t("monitoring.title")}</SectionTitle>
        <p className="mt-2 text-sm font-medium text-destructive">
          {t("monitoring.loadFailed")}
        </p>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          {t("monitoring.loadFailedHint")}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-3 min-h-11 rounded-full font-semibold"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t("monitoring.refresh")}
        </Button>
      </section>
    );
  }
  const data = query.data;
  const encryptionCopy = nativeEncryptionMonitoringCopy(language);
  const percent = new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const ms = (value: number | null) =>
    value === null ? "—" : t("monitoring.ms", { count: formatNumber(value) });
  const date = (value: string | null) => (value ? formatDateTime(value, language) : "—");

  return (
    <div className="space-y-6">
      {query.isError && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t("monitoring.refreshFailed")}
        </p>
      )}
      <section className={panelCls}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <SectionTitle>{t("monitoring.title")}</SectionTitle>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              {t("monitoring.subtitle")}
            </p>
            <p className="mt-2 text-sm font-medium">
              {data.overall === "ok"
                ? t("monitoring.overallOk")
                : t("monitoring.overallDegraded")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground tabular-nums">
              {t("monitoring.generatedAt", { date: date(data.generatedAt) })}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(event) => setAutoRefresh(event.target.checked)}
                className="size-4 accent-primary"
              />
              {t("monitoring.autoRefresh")}
            </label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 rounded-full font-semibold"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {t("monitoring.refresh")}
            </Button>
          </div>
        </div>
      </section>

      <section className={panelCls} aria-labelledby="admin-encryption-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="admin-encryption-title" className="text-base font-semibold">{encryptionCopy.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{encryptionCopy.caveat}</p>
          </div>
          {data.encryption?.available && <span className="rounded-full border border-border px-3 py-1 text-xs font-medium">{data.encryption.counts.required ? encryptionCopy.required : encryptionCopy.optional}</span>}
        </div>
        {!data.encryption?.available ? <p className="mt-4 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{encryptionCopy.warnings.unavailable}</p> : <>
          <dl className="mt-4 grid grid-cols-2 gap-3">
            {[{ label: encryptionCopy.rooms, value: data.encryption.counts.rooms }, { label: encryptionCopy.pending, value: data.encryption.counts.awaitingCutover }].map(item => <div key={item.label} className="min-w-0 rounded-xl border border-border bg-muted/40 p-3"><dt className="break-words text-xs text-muted-foreground">{item.label}</dt><dd className="mt-1 text-2xl font-semibold tabular-nums">{formatNumber(item.value)}</dd></div>)}
          </dl>
          <ul className="mt-4 grid gap-2 sm:grid-cols-3">
            {(["dm", "group", "files"] as const).map(key => <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"><span className="text-sm font-medium">{encryptionCopy[key]}</span><StatusPill status={data.encryption!.available && data.encryption.runtime?.[key] ? "ok" : "not-configured"} /></li>)}
          </ul>
          {data.encryption.warnings.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">{encryptionCopy.noWarning}</p> : <ul className="mt-4 space-y-2" aria-live="polite">{data.encryption.warnings.map(key => <li key={key} className="rounded-lg border border-destructive/35 bg-destructive/5 p-3 text-sm text-foreground">{data.encryption!.available && key in data.encryption.counts && typeof data.encryption.counts[key as keyof typeof data.encryption.counts] === "number" && <strong className="me-2 tabular-nums">{formatNumber(Number(data.encryption.counts[key as keyof typeof data.encryption.counts]))}</strong>}{encryptionCopy.warnings[key]}</li>)}</ul>}
        </>}
      </section>

      <section className={panelCls}>
        <SectionTitle>{t("monitoring.services")}</SectionTitle>
        <ul className="mt-3 divide-y divide-border">
          {data.services.map((service) => (
            <li
              key={service.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="text-sm font-medium">
                {SERVICE_LABELS[service.id] ? t(SERVICE_LABELS[service.id]) : service.id}
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="text-xs text-muted-foreground tabular-nums">
                  {ms(service.latencyMs)}
                </span>
                <StatusPill status={service.status} />
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <div>
          <SectionTitle>{t("monitoring.apiTitle")}</SectionTitle>
          <p className="mt-1 text-sm text-muted-foreground">{t("monitoring.apiNote")}</p>
        </div>
        {data.api.windowSize === 0 ? (
          <div className={panelCls}>
            <EmptyLine />
            <p className="px-4 pb-4 text-center text-sm text-muted-foreground">
              {t("monitoring.apiEmpty")}
            </p>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label={t("monitoring.apiRequests")} value={formatNumber(data.api.totalRecorded)} />
              <Stat label={t("monitoring.apiWindow")} value={formatNumber(data.api.windowSize)} />
              <Stat label={t("monitoring.apiErrors")} value={formatNumber(data.api.errors)} />
              <Stat label={t("monitoring.apiErrorRate")} value={percent.format(data.api.errorRate)} />
              <Stat label={t("monitoring.apiAvg")} value={ms(data.api.avgMs)} />
              <Stat label="p50" value={ms(data.api.p50Ms)} />
              <Stat label="p95" value={ms(data.api.p95Ms)} />
              <Stat label="p99" value={ms(data.api.p99Ms)} />
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("monitoring.apiSince", { date: date(data.api.since) })}
            </p>
            <TableWrap>
              <thead>
                <tr className="border-b border-border">
                  <th className={thCls}>{t("monitoring.colPath")}</th>
                  <th className={thCls}>{t("monitoring.colCount")}</th>
                  <th className={thCls}>{t("monitoring.colErrors")}</th>
                  <th className={thCls}>{t("monitoring.apiAvg")}</th>
                  <th className={thCls}>p50</th>
                  <th className={thCls}>p95</th>
                </tr>
              </thead>
              <tbody>
                {[
                  ...(data.api.interactionPaths ?? []),
                  ...data.api.topPaths.filter(row => !data.api.interactionPaths?.some(write => write.path === row.path)),
                ].map((row) => (
                  <tr key={row.path} className="border-b border-border last:border-0">
                    <td className={`${tdCls} font-mono text-xs`}>{row.path}</td>
                    <td className={`${tdCls} tabular-nums`}>{formatNumber(row.count)}</td>
                    <td className={`${tdCls} tabular-nums`}>{formatNumber(row.errors)}</td>
                    <td className={`${tdCls} tabular-nums`}>{ms(row.avgMs)}</td>
                    <td className={`${tdCls} tabular-nums`}>{ms(row.p50Ms ?? null)}</td>
                    <td className={`${tdCls} tabular-nums`}>{ms(row.p95Ms)}</td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={panelCls}>
          <SectionTitle>{t("monitoring.realtimeTitle")}</SectionTitle>
          <dl className="mt-2">
            <Row
              label={t("monitoring.sseConnections")}
              value={formatNumber(data.realtime.sseConnections)}
            />
            <Row
              label={t("monitoring.activeSessions")}
              value={
                data.realtime.available
                  ? formatNumber(data.realtime.activeSessions)
                  : t("monitoring.unavailable")
              }
            />
            <Row
              label={t("monitoring.activeUsers")}
              value={
                data.realtime.available
                  ? formatNumber(data.realtime.activeUsers)
                  : t("monitoring.unavailable")
              }
            />
          </dl>
        </section>

        <section className={panelCls}>
          <SectionTitle>{t("monitoring.versionTitle")}</SectionTitle>
          <dl className="mt-2">
            <Row label={t("monitoring.versionApp")} value={data.version.app} />
            <Row label={t("monitoring.versionCommit")} value={data.version.commit ?? "—"} />
            <Row label={t("monitoring.versionNode")} value={data.version.node} />
            <Row
              label={t("monitoring.versionUptime")}
              value={formatNumber(data.version.uptimeSeconds)}
            />
            <Row label={t("monitoring.versionEnv")} value={data.version.nodeEnv ?? "—"} />
          </dl>
        </section>
      </div>

      <section className={panelCls}>
        <SectionTitle>{t("monitoring.storageTitle")}</SectionTitle>
        <dl className="mt-2 grid gap-x-8 sm:grid-cols-2">
          <Row label={t("monitoring.mediaObjects")} value={formatNumber(data.storage.mediaObjects)} />
          <Row label={t("monitoring.postImages")} value={formatNumber(data.storage.postImages)} />
          <Row label={t("monitoring.messageMedia")} value={formatNumber(data.storage.messageMedia)} />
          <Row label={t("monitoring.storyMedia")} value={formatNumber(data.storage.storyMedia)} />
          <Row label={t("monitoring.avatars")} value={formatNumber(data.storage.avatars)} />
          <Row label={t("monitoring.banners")} value={formatNumber(data.storage.banners)} />
          <Row
            label={t("monitoring.s3Objects")}
            value={
              !data.storage.s3.configured
                ? t("monitoring.statusNotConfigured")
                : data.storage.s3.objects === null
                  ? t("monitoring.unavailable")
                  : formatNumber(data.storage.s3.objects)
            }
          />
          <Row
            label={t("monitoring.s3Bytes")}
            value={
              !data.storage.s3.configured
                ? t("monitoring.statusNotConfigured")
                : formatBytes(data.storage.s3.bytes, language)
            }
          />
        </dl>
        {data.storage.s3.configured && data.storage.s3.objects === null && (
          <p className="mt-2 text-sm text-destructive">{t("monitoring.s3Unavailable")}</p>
        )}
        {data.storage.s3.truncated && (
          <p className="mt-2 text-sm text-muted-foreground">{t("monitoring.s3Truncated")}</p>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionTitle>{t("monitoring.jobsTitle")}</SectionTitle>
          {(data.jobs.byStatus.failed ?? 0) > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 rounded-full font-semibold"
              disabled={retryAll.isPending}
              onClick={() => retryAll.mutate({ limit: 100 })}
            >
              {t("monitoring.jobsRetryAll")}
            </Button>
          )}
        </div>
        {!data.jobs.available ? (
          <div className={panelCls}>
            <p className="text-sm text-muted-foreground">{t("monitoring.jobsUnavailable")}</p>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label={t("monitoring.jobsPending")} value={formatNumber(data.jobs.byStatus.pending ?? 0)} />
              <Stat label={t("monitoring.jobsRunning")} value={formatNumber(data.jobs.byStatus.running ?? 0)} />
              <Stat label={t("monitoring.jobsDone")} value={formatNumber(data.jobs.byStatus.done ?? 0)} />
              <Stat label={t("monitoring.jobsFailed")} value={formatNumber(data.jobs.byStatus.failed ?? 0)} />
            </div>
            <dl className={panelCls}>
              <Row label={t("monitoring.jobsOldestDue")} value={date(data.jobs.oldestDuePendingAt)} />
              <Row label={t("monitoring.jobsNext")} value={date(data.jobs.nextPendingAt)} />
            </dl>
            {data.jobs.failedRecent.length > 0 && (
              <TableWrap records>
                <thead role="rowgroup">
                  <tr role="row" className="border-b border-border">
                    <th scope="col" className={thCls}>{t("monitoring.colType")}</th>
                    <th scope="col" className={thCls}>{t("monitoring.colAttempts")}</th>
                    <th scope="col" className={thCls}>{t("monitoring.colLastError")}</th>
                    <th scope="col" className={thCls}>{t("monitoring.colUpdated")}</th>
                    <th scope="col" className={thCls}>{t("admin.colActions")}</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {data.jobs.failedRecent.map((job: (typeof data.jobs.failedRecent)[number]) => (
                    <tr role="row" key={job.id} className="border-b border-border last:border-0">
                      <RecordCell label={t("monitoring.colType")} className={`${tdCls} font-mono text-xs`}>{job.type}</RecordCell>
                      <RecordCell label={t("monitoring.colAttempts")} className={`${tdCls} tabular-nums`}>
                        {formatNumber(job.attempts)}/{formatNumber(job.maxAttempts)}
                      </RecordCell>
                      <RecordCell label={t("monitoring.colLastError")} className={`${tdCls} max-w-xs truncate text-muted-foreground`}>
                        {job.lastError ?? "—"}
                      </RecordCell>
                      <RecordCell label={t("monitoring.colUpdated")} className={`${tdCls} tabular-nums`}>{date(job.updatedAt)}</RecordCell>
                      <RecordCell label={t("admin.colActions")} className={tdCls}>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 rounded-full font-semibold"
                          disabled={retryJob.isPending}
                          onClick={() => retryJob.mutate({ id: job.id })}
                        >
                          {t("monitoring.jobsRetry")}
                        </Button>
                      </RecordCell>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </>
        )}
      </section>

      <section className="space-y-3">
        <SectionTitle>{t("monitoring.errorsTitle")}</SectionTitle>
        {!data.errors.available ? (
          <div className={panelCls}>
            <p className="text-sm text-muted-foreground">{t("monitoring.errorsUnavailable")}</p>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label={t("monitoring.errors24h")} value={formatNumber(data.errors.last24h)} />
              <Stat label={t("monitoring.errors7d")} value={formatNumber(data.errors.last7d)} />
              {Object.entries(data.errors.bySource).map(([source, count]) => (
                <Stat key={source} label={errorSourceLabel(source, t)} value={formatNumber(count)} />
              ))}
            </div>
            {data.errors.topMessages.length > 0 && (
              <div className={panelCls}>
                <h3 className="text-sm font-semibold">{t("monitoring.errorsTop")}</h3>
                <ul className="mt-2 divide-y divide-border">
                  {data.errors.topMessages.map((row: (typeof data.errors.topMessages)[number]) => (
                    <li
                      key={row.message}
                      className="flex items-baseline justify-between gap-3 py-2"
                    >
                      <span className="min-w-0 truncate text-sm">{row.message}</span>
                      <span className="text-sm font-medium tabular-nums">
                        {formatNumber(row.count)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.errors.recent.length > 0 && (
              <TableWrap records>
                <thead role="rowgroup">
                  <tr role="row" className="border-b border-border">
                    <th scope="col" className={thCls}>{t("monitoring.colWhen")}</th>
                    <th scope="col" className={thCls}>{t("monitoring.colMessage")}</th>
                    <th scope="col" className={thCls}>{t("monitoring.colPath")}</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {data.errors.recent.map((row: (typeof data.errors.recent)[number]) => (
                    <tr role="row" key={row.id} className="border-b border-border last:border-0">
                      <RecordCell label={t("monitoring.colWhen")} className={`${tdCls} tabular-nums`}>{date(row.createdAt)}</RecordCell>
                      <RecordCell label={t("monitoring.colMessage")} className={`${tdCls} max-w-md truncate`}>{row.message}</RecordCell>
                      <RecordCell label={t("monitoring.colPath")} className={`${tdCls} font-mono text-xs`}>{row.path ?? "—"}</RecordCell>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            )}
          </>
        )}
      </section>

      <section className="space-y-3">
        <SectionTitle>{t("monitoring.migrationsTitle")}</SectionTitle>
        {!data.migrations.available ? (
          <div className={panelCls}>
            <p className="text-sm text-muted-foreground">
              {t("monitoring.migrationsUnavailable")}
            </p>
          </div>
        ) : (
          <>
            <div className={panelCls}>
              <dl>
                <Row
                  label={t("monitoring.migrationsTitle")}
                  value={t("monitoring.migrationsApplied", {
                    applied: formatNumber(data.migrations.applied),
                    total: formatNumber(data.migrations.total),
                  })}
                />
                <Row
                  label={t("monitoring.stateUnfinished")}
                  value={formatNumber(data.migrations.unfinished)}
                />
                <Row label={t("monitoring.migrationsLatest")} value={data.migrations.latest ?? "—"} />
              </dl>
            </div>
            <TableWrap records>
              <thead role="rowgroup">
                <tr role="row" className="border-b border-border">
                  <th scope="col" className={thCls}>{t("monitoring.colMigration")}</th>
                  <th scope="col" className={thCls}>{t("monitoring.colState")}</th>
                  <th scope="col" className={thCls}>{t("monitoring.colWhen")}</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {data.migrations.items.map((row) => (
                  <tr role="row" key={row.name} className="border-b border-border last:border-0">
                    <RecordCell label={t("monitoring.colMigration")} className={`${tdCls} font-mono text-xs`}>{row.name}</RecordCell>
                    <RecordCell label={t("monitoring.colState")} className={tdCls}>
                      {row.state === "applied"
                        ? t("monitoring.stateApplied")
                        : row.state === "unfinished"
                          ? t("monitoring.stateUnfinished")
                          : t("monitoring.stateRolledBack")}
                    </RecordCell>
                    <RecordCell label={t("monitoring.colWhen")} className={`${tdCls} tabular-nums`}>{date(row.finishedAt ?? row.startedAt)}</RecordCell>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={panelCls}>
          <SectionTitle>{t("monitoring.backupsTitle")}</SectionTitle>
          {!data.backups.configured ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {t("monitoring.backupsNotConfigured")}
            </p>
          ) : !data.backups.readable ? (
            <p className="mt-2 text-sm text-destructive">{t("monitoring.backupsUnreadable")}</p>
          ) : data.backups.items.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t("monitoring.backupsEmpty")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {data.backups.items.map((item) => (
                <li key={item.name} className="py-2">
                  <span className="block truncate font-mono text-xs">{item.name}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                    {formatBytes(item.bytes, language)}
                    {" · "}
                    {date(item.modifiedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={panelCls}>
          <SectionTitle>{t("monitoring.deploysTitle")}</SectionTitle>
          {!data.deploys.configured ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {t("monitoring.deploysNotConfigured")}
            </p>
          ) : !data.deploys.readable ? (
            <p className="mt-2 text-sm text-destructive">{t("monitoring.deploysUnreadable")}</p>
          ) : data.deploys.items.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t("monitoring.deploysEmpty")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {data.deploys.items.map((item, index) => (
                <li key={`${item.at}-${index}`} className="py-2">
                  <span className="block text-sm font-medium tabular-nums">{date(item.at)}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {item.version ?? "—"}
                    {" · "}
                    {item.commit ?? "—"}
                    {item.by ? ` · ${item.by}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className={panelCls}>
        <SectionTitle>{t("monitoring.integrationsTitle")}</SectionTitle>
        <ul className="mt-3 divide-y divide-border">
          {data.integrations.map((integration) => (
            <li
              key={integration.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="text-sm font-medium">
                {INTEGRATION_LABELS[integration.id]
                  ? t(INTEGRATION_LABELS[integration.id])
                  : integration.id}
              </span>
              <StatusPill status={integration.status} />
            </li>
          ))}
        </ul>
      </section>

      <section className={panelCls}>
        <SectionTitle>{t("monitoring.configTitle")}</SectionTitle>
        <p className="mt-1 text-sm text-muted-foreground">{t("monitoring.configNote")}</p>
        <div className="mt-4 grid gap-6 md:grid-cols-2">
          {data.config.map((group) => (
            <div key={group.group}>
              <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {GROUP_LABELS[group.group] ? t(GROUP_LABELS[group.group]) : group.group}
              </h3>
              <ul className="mt-2 divide-y divide-border">
                {group.keys.map((entry) => (
                  <li
                    key={entry.key}
                    className="flex items-center justify-between gap-3 py-1.5"
                  >
                    <span className="font-mono text-xs">{entry.key}</span>
                    <span
                      className={
                        entry.set
                          ? "text-xs font-semibold text-primary-text"
                          : "text-xs text-muted-foreground"
                      }
                    >
                      {entry.set ? t("monitoring.configSet") : t("monitoring.configNotSet")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
