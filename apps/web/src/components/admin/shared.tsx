import { Button } from "@blabber/ui/components/button";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { formatDateOnly } from "@/lib/format";
import { useI18n, type I18n, type MessageKey } from "@/lib/i18n";

/**
 * Shared admin panel pieces (Etap 6): tables, stat blocks, an SVG bar
 * chart (no chart dependency), two-step confirm buttons and paging.
 * Design: white cards, hairline borders, compact sans headings, one accent. All copy goes through i18n.
 */

export const panelCls = "rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4 sm:p-5";
export const inputCls =
  "mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none";
export const labelCls = "block text-sm font-medium";
export const thCls = "border-b border-border bg-muted/60 px-3 py-2.5 text-start text-xs font-semibold tracking-wide break-words text-muted-foreground uppercase";
export const tdCls = "px-3 py-2 align-top text-sm break-words";

/** Leave log bodies and protocol names intact; localize the source label. */
export function errorSourceLabel(source: string, t: I18n["t"]) {
  switch (source) {
    case "server": return t("status.server");
    case "trpc": return "tRPC";
    case "http": return t("status.http");
    default: return source;
  }
}

export function useAdminInvalidate() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries();
  };
}

/** Mutation callbacks shared by admin actions: toast + refresh everything. */
export function useAdminMutationOptions(successKey: MessageKey = "admin.done") {
  const { t, tError } = useI18n();
  const invalidate = useAdminInvalidate();
  return {
    onSuccess: async () => {
      toast.success(t(successKey));
      await invalidate();
    },
    onError: (error: unknown) => toast.error(tError(error)),
  };
}

export function LoadingLine() {
  const { t } = useI18n();
  return (
    <p className="px-4 py-8 text-sm text-muted-foreground" role="status">
      {t("common.loading")}
    </p>
  );
}

export function ErrorLine() {
  const { t } = useI18n();
  return (
    <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
      {t("admin.loadError")}
    </p>
  );
}

export function EmptyLine() {
  const { t } = useI18n();
  return <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("admin.empty")}</p>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{children}</h2>;
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-3">
      <p className="text-xs font-semibold tracking-wide break-words text-muted-foreground uppercase">{label}</p>
      <p className="mt-1 text-[22px] leading-7 font-semibold break-all tabular-nums">{value}</p>
    </div>
  );
}

/** Keeps one table and one set of action controls across screen sizes.
 * Data matrices scroll locally; record tables show their header on each field. */
export function TableWrap({ children, records = false }: { children: ReactNode; records?: boolean }) {
  return (
    <div className="console-table-wrap" data-records={records || undefined}
      tabIndex={records ? undefined : 0}>
      <table role="table" className="console-table">{children}</table>
    </div>
  );
}

export function RecordCell({ label, className = tdCls, children }: { label: string; className?: string; children: ReactNode }) {
  return <td role="cell" className={className}><span aria-hidden="true" className="console-field-label">{label}</span>
    <div className="console-field-value">{children}</div></td>;
}

/** Two-step confirm: first click arms, second executes. */
export function ConfirmButton({
  label,
  disabled,
  onConfirm,
  variant = "outline",
}: {
  label: string;
  disabled?: boolean;
  onConfirm: () => void;
  variant?: "outline" | "destructive" | "default";
}) {
  const { t } = useI18n();
  const [armed, setArmed] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant={armed ? "destructive" : variant}
      className="min-h-11 rounded-full font-semibold"
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
    >
      {armed ? t("admin.confirmAction") : label}
    </Button>
  );
}

export function Pager({
  offset,
  limit,
  total,
  onPage,
}: {
  offset: number;
  limit: number;
  total: number;
  onPage: (offset: number) => void;
}) {
  const { t, formatNumber } = useI18n();
  if (total <= limit) {
    return <p className="mt-3 text-sm text-muted-foreground">{t("admin.total", { count: formatNumber(total) })}</p>;
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={offset === 0} onClick={() => onPage(Math.max(0, offset - limit))}>
        {t("admin.prevPage")}
      </Button>
      <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={offset + limit >= total} onClick={() => onPage(offset + limit)}>
        {t("admin.nextPage")}
      </Button>
      <span className="text-sm text-muted-foreground">{t("admin.total", { count: formatNumber(total) })}</span>
    </div>
  );
}

/** Plain SVG bar chart for a daily series. Values come from the API. */
export function BarChart({ data }: { data: Array<{ date: string; count: number }> }) {
  const { formatNumber, language } = useI18n();
  const labels = data.map((d) => ({
    date: formatDateOnly(d.date, language),
    count: formatNumber(d.count),
  }));
  const max = Math.max(1, ...data.map((d) => d.count));
  const width = 560;
  const height = 120;
  const barWidth = width / Math.max(1, data.length);
  return (
    <figure>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label={labels.map((d) => `${d.date}: ${d.count}`).join("; ")}>
        {data.map((d, i) => {
          const h = d.count === 0 ? 0 : Math.max(2, (d.count / max) * (height - 18));
          return (
            <rect
              key={d.date}
              x={i * barWidth + 2}
              y={height - h}
              width={Math.max(2, barWidth - 4)}
              height={h}
              className="fill-primary"
            >
              <title>{`${labels[i]?.date}: ${labels[i]?.count}`}</title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{labels[0]?.date}</span>
        <span>{labels.at(-1)?.date}</span>
      </figcaption>
    </figure>
  );
}

export function formatBytes(bytes: number | null, language: string): string {
  if (bytes === null) return "—";
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return new Intl.NumberFormat(language, {
    style: "unit", unit: units[unit], unitDisplay: "short",
    maximumFractionDigits: value >= 100 ? 0 : 1,
  }).format(value);
}

export type AdminPermissions = string[];

export function hasPermission(permissions: AdminPermissions, permission: string): boolean {
  return permissions.includes(permission);
}
