import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

type BannerNotice = { id: string; title: string; body: string; level: "info" | "warning" | "critical" };

function isBannerNotice(value: unknown): value is BannerNotice {
  if (!value || typeof value !== "object") return false;
  return "id" in value && typeof value.id === "string" &&
    "title" in value && typeof value.title === "string" &&
    "body" in value && typeof value.body === "string" &&
    "level" in value && (value.level === "info" || value.level === "warning" || value.level === "critical");
}

/**
 * Global announcement banner (Etap 6). Reads active announcements from
 * the public admin.listActiveAnnouncements endpoint; dismissal is
 * per-session state only, so a critical notice returns on next load.
 * Wired in __root above the outlet; the shell may restyle it later.
 */
export function AnnouncementBanner() {
  const { t } = useI18n();
  const query = useQuery(trpc.admin.listActiveAnnouncements.queryOptions());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const data: unknown = query.data;
  const items = Array.isArray(data) ? data.filter(isBannerNotice).filter(item => !dismissed.has(item.id)) : [];
  if (items.length === 0) return null;

  return (
    <section data-site-announcements aria-label={t("admin.announcementsLabel")} className="border-b border-border bg-card">
      <div className="mx-auto w-full max-w-6xl space-y-2 px-4 py-3">
        {items.map((item) => (
          <div
            key={item.id}
            role={item.level === "critical" ? "alert" : "status"}
            className={
              item.level === "critical"
                ? "flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2"
                : item.level === "warning"
                  ? "flex items-start gap-3 rounded-xl border border-border bg-muted px-3 py-2"
                  : "flex items-start gap-3 rounded-xl border border-border px-3 py-2"
            }
          >
            <p className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
              <span className="font-semibold">{item.title}</span>
              <span className="mt-0.5 block text-muted-foreground">{item.body}</span>
            </p>
            <button
              type="button"
              aria-label={t("admin.dismissAnnouncement")}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={() =>
                setDismissed((prev) => {
                  const next = new Set(prev);
                  next.add(item.id);
                  return next;
                })
              }
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
