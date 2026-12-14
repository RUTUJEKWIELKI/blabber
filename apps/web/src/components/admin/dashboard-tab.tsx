import { useQuery } from "@tanstack/react-query";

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
  const query = useQuery(trpc.admin.dashboard.queryOptions());
  const system = useQuery({
    ...trpc.admin.system.queryOptions(),
    enabled: hasPermission(permissions, "system.view"),
  });

  if (query.isPending) return <LoadingLine />;
  if (query.isError || !query.data) return <ErrorLine />;
  const data = query.data;
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 0 });
  const stats: Array<[string, number]> = [
    [t("admin.statUsers"), data.counts.users],
    [t("admin.statPosts"), data.counts.posts],
    [t("admin.statMessages"), data.counts.messages],
    [t("admin.statOpenReports"), data.counts.openReports],
    [t("admin.statOpenAppeals"), data.counts.openAppeals],
    [t("admin.statConversations"), data.counts.conversations],
    [t("admin.statActiveStories"), data.counts.activeStories],
    [t("admin.statUpcomingEvents"), data.counts.upcomingEvents],
    [t("admin.statSuspended"), data.counts.suspendedUsers],
    [t("admin.activeDay"), data.activity.dau],
    [t("admin.activeWeek"), data.activity.wau],
    [t("admin.activeMonth"), data.activity.mau],
  ];

  return (
    <div className="space-y-6">
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(([label, value]) => (
          <Stat key={label} label={label} value={formatNumber(value)} />
        ))}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className={panelCls}>
          <SectionTitle>{t("admin.newUsers14")}</SectionTitle>
          <div className="mt-3">
            <BarChart data={data.newUsers14d} />
          </div>
        </div>
        <div className={panelCls}>
          <SectionTitle>{t("admin.newPosts14")}</SectionTitle>
          <div className="mt-3">
            <BarChart data={data.newPosts14d} />
          </div>
        </div>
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
                    {t("admin.retentionWeek", { n: i })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.retention.map((row) => (
                <tr key={row.cohort} className="border-b border-border last:border-0">
                  <td className={`${tdCls} tabular-nums`}>{row.cohort}</td>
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
