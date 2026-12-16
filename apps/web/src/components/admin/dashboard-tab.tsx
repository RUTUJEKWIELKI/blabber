import { Link } from "@tanstack/react-router";
import { ArrowUpRight, Download, RefreshCw, Wrench } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { formatDateOnly } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import {
  BarChart,
  ErrorLine,
  LoadingLine,
  SectionTitle,
  Stat,
  TableWrap,
  formatBytes,
  hasPermission,
  panelCls,
  tdCls,
  thCls,
  type AdminPermissions,
} from "./shared";

export function DashboardTab({ permissions }: { permissions: AdminPermissions }) {
  const { t, formatNumber, language } = useI18n();
  const [days, setDays] = useState(14);
  const [auto, setAuto] = useState(false);
  const refetchInterval = auto ? 30_000 : false;
  const query = useQuery({ ...trpc.admin.dashboard.queryOptions(), refetchInterval });
  const system = useQuery({
    ...trpc.admin.system.queryOptions(),
    refetchInterval,
    enabled: hasPermission(permissions, "system.view"),
  });

  if (query.isPending) return <LoadingLine />;
  if (query.isError || !query.data) return <ErrorLine />;
  const data = query.data;
  const posts = data.newPosts14d.slice(-days);
  const users = data.newUsers14d.slice(-days);
  function download() {
    const rows = users.map((entry, index) => [entry.date, entry.count, posts[index]?.count ?? 0].join(","));
    const blob = new Blob([["date,new_users,new_posts", ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `incommon-${days}d.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 0 });
  const stats: Array<[string, number]> = [
    [t("admin.statUsers"), data.counts.users],
    [t("admin.statPosts"), data.counts.posts],
    [t("admin.statMessages"), data.counts.messages],
    [t("service.hidden"), data.counts.hiddenPosts],
    [t("service.trash"), data.counts.trashedPosts],
    [t("admin.statConversations"), data.counts.conversations],
    [t("admin.statActiveStories"), data.counts.activeStories],
    [t("admin.statUpcomingEvents"), data.counts.upcomingEvents],
    [t("admin.statSuspended"), data.counts.suspendedUsers],
    [t("admin.activeDay"), data.activity.dau],
    [t("admin.activeWeek"), data.activity.wau],
    [t("admin.activeMonth"), data.activity.mau],
  ];

  const queues = [
    { tab: "reports", permission: "reports.review", label: t("admin.statOpenReports"), count: data.counts.openReports },
    { tab: "appeals", permission: "appeals.review", label: t("admin.statOpenAppeals"), count: data.counts.openAppeals },
  ];
  return (
    <div className="space-y-5">
      <section className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="inline-flex cursor-pointer items-center gap-2 text-muted-foreground">
          <input type="checkbox" className="size-4 accent-primary" checked={auto} onChange={event => setAuto(event.target.checked)} />
          {t("monitoring.autoRefresh")}
        </label>
        <button type="button" className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border bg-card px-3 font-medium hover:bg-muted"
          disabled={query.isFetching || system.isFetching} onClick={() => {
            void query.refetch();
            if (hasPermission(permissions, "system.view")) void system.refetch();
          }}>
          <RefreshCw className="size-4" aria-hidden="true" />
          {t("monitoring.refresh")}
        </button>
      </section>
      <section className="flex flex-wrap gap-3">
        {queues.filter(item => hasPermission(permissions, item.permission)).map(item => (
          <Link key={item.tab} to="/admin" search={{ tab: item.tab }} className="admin-queue">
            <ArrowUpRight className="float-right size-4" aria-hidden="true" />
            {item.label}
            <strong className="mt-1 block text-2xl tabular-nums">{formatNumber(item.count)}</strong>
          </Link>
        ))}
        {system.data && hasPermission(permissions, "flags.manage") && (
          <Link to="/admin" search={{ tab: "flags" }} className="admin-queue" data-maintenance={system.data.maintenance}>
            <Wrench className="float-right size-4" aria-hidden="true" />
            {t("admin.maintenanceTitle")}
            <strong className="mt-2 block text-lg">{system.data.maintenance ? t("common.on") : t("common.off")}</strong>
          </Link>
        )}
      </section>
      <section className="flex flex-wrap items-center gap-2">
        <SectionTitle>{t("service.activity")}</SectionTitle>
        <section className="ml-auto flex flex-wrap gap-1">
          {[7, 14].map(size => (
            <button type="button" key={size} aria-pressed={days === size} onClick={() => setDays(size)}
              className="min-h-11 cursor-pointer rounded-control px-3 text-sm font-medium hover:bg-muted aria-pressed:bg-accent aria-pressed:text-primary-text">
              {size === 7 ? t("service.week") : t("service.fortnight")}
            </button>
          ))}
          <button type="button" onClick={download} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border bg-card px-3 text-sm font-medium hover:bg-muted">
            <Download className="size-4" aria-hidden="true" />
            {t("service.csv")}
          </button>
        </section>
      </section>
      <section className="grid gap-3 sm:grid-cols-2">
        {[{ title: t("admin.tabUsers"), series: users }, { title: t("admin.tabPosts"), series: posts }].map(({ title, series }) => (
          <section className={panelCls} key={title}>
            <h3 className="mb-4 flex items-center justify-between text-sm font-medium">
              {title}
              <strong className="text-xl tabular-nums">+{formatNumber(series.reduce((sum, item) => sum + item.count, 0))}</strong>
            </h3>
            <BarChart data={series} />
          </section>
        ))}
      </section>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(([label, value]) => (
          <Stat key={label} label={label} value={formatNumber(value)} />
        ))}
      </section>

      <section>
        <SectionTitle>{t("admin.retention")}</SectionTitle>
        <div className="mt-3">
          <TableWrap>
            <thead>
              <tr className="border-b border-border">
                <th className={thCls}>{t("admin.retentionCohort")}</th>
                <th className={thCls}>{t("admin.retentionSize")}</th>
                {data.retention[0]?.retained.map((_, i) => (
                  <th key={i} className={thCls}>
                    {t("admin.retentionWeek", { n: formatNumber(i) })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.retention.map((row) => (
                <tr key={row.cohort} className="border-b border-border last:border-0">
                  <td className={`${tdCls} tabular-nums`}>{formatDateOnly(row.cohort, language)}</td>
                  <td className={`${tdCls} tabular-nums`}>{formatNumber(row.size)}</td>
                  {row.retained.map((value, i) => (
                    <td key={i} className={`${tdCls} tabular-nums`}>
                      {value === null ? "—" : percent.format(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className={panelCls}>
          <SectionTitle>{t("admin.storage")}</SectionTitle>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{t("admin.storageMedia")}</dt>
              <dd className="tabular-nums">{formatNumber(data.storage.mediaObjects)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{t("admin.storageS3")}</dt>
              <dd>{data.storage.s3.configured ? data.storage.s3.bucket : t("admin.storageNotConfigured")}</dd>
            </div>
            {data.storage.s3.configured && (
              <>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.storageObjects")}</dt>
                  <dd className="tabular-nums">
                    {data.storage.s3.objects === null ? t("admin.storageUnknown") : formatNumber(data.storage.s3.objects)}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.storageBytes")}</dt>
                  <dd className="tabular-nums">{formatBytes(data.storage.s3.bytes, language)}</dd>
                </div>
                {data.storage.s3.truncated && (
                  <p className="text-xs text-muted-foreground">{t("admin.storageTruncated")}</p>
                )}
              </>
            )}
          </dl>
        </div>

        {hasPermission(permissions, "system.view") && (
          <div className={panelCls}>
            <SectionTitle>{t("admin.system")}</SectionTitle>
            {system.isPending ? (
              <LoadingLine />
            ) : system.isError || !system.data ? (
              <ErrorLine />
            ) : (
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.systemVersion")}</dt>
                  <dd className="tabular-nums">{system.data.version}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.systemNode")}</dt>
                  <dd className="tabular-nums">{system.data.nodeVersion}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.systemUptime")}</dt>
                  <dd className="tabular-nums">{formatNumber(system.data.uptimeSeconds)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.systemDatabase")}</dt>
                  <dd>{system.data.database === "ok" ? t("admin.statusOk") : t("admin.statusError")}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.systemDbLatency")}</dt>
                  <dd className="tabular-nums">{formatNumber(system.data.dbLatencyMs)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.systemRedis")}</dt>
                  <dd>{system.data.redisConfigured ? t("admin.configured") : t("admin.notConfigured")}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.systemJobs")}</dt>
                  <dd className="tabular-nums">
                    {system.data.jobs.present && system.data.jobs.total !== null
                      ? formatNumber(system.data.jobs.total)
                      : t("admin.systemJobsNone")}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t("admin.maintenanceTitle")}</dt>
                  <dd>{system.data.maintenance ? t("admin.maintenanceOn") : t("admin.maintenanceOff")}</dd>
                </div>
              </dl>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
