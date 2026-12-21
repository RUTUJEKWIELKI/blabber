import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { officialInboxCopy } from "@/lib/i18n/official-inbox";
import { trpc } from "@/utils/trpc";

type OfficialNotice = { id: string; title: string; body: string; createdAt: string };

function isOfficialNotice(value: unknown): value is OfficialNotice {
  if (typeof value !== "object" || value === null) return false;
  return "id" in value && typeof value.id === "string" &&
    "title" in value && typeof value.title === "string" &&
    "body" in value && typeof value.body === "string" &&
    "createdAt" in value && typeof value.createdAt === "string";
}

/** An app-owned, read-only channel, not a user-shaped conversation.
 * Only active, public, administrator-published notices belong here. No
 * account is created, and no message, delivery, or read receipt is written.
 */
export function OfficialInbox() {
  const { t, language } = useI18n();
  const [title, welcome] = officialInboxCopy[language];
  const [open, setOpen] = useState(false);
  const panel = useId();
  const announcements = useQuery({
    ...trpc.admin.listActiveAnnouncements.queryOptions(),
    enabled: open,
    staleTime: 0,
  });

  const data: unknown = announcements.data;
  const items = Array.isArray(data) ? data.filter(isOfficialNotice) : [];

  return (
    <section className="mb-3 min-w-0 rounded-xl border border-border bg-card">
      <button type="button" aria-expanded={open} aria-controls={panel}
        onClick={() => setOpen(value => !value)}
        className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-start text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">
        <img src="/icon.svg" width="28" height="28" alt="" className="size-7 shrink-0 rounded-md border border-border" />
        {title}
        <ChevronDown aria-hidden="true" className={open ? "ms-auto size-4 shrink-0 rotate-180" : "ms-auto size-4 shrink-0"} />
      </button>
      <section id={panel} aria-label={title} hidden={!open} className="border-t border-border px-4 py-3 text-sm">
        {open && <>
          <p className="max-w-prose leading-relaxed">{welcome}</p>
          <a href="/changelog" className="inline-flex min-h-11 items-center font-semibold text-primary-text underline underline-offset-4">{t("beta7.navChangelog")}</a>
          {announcements.isPending && <p role="status">{t("common.loading")}</p>}
          {announcements.isError ? <p role="status">
            {t("error.generic")}{" "}
            <button type="button" className="min-h-11 underline" onClick={() => void announcements.refetch()}>{t("common.tryAgain")}</button>
          </p> : items.length > 0 && (
            <ul className="divide-y divide-border border-t border-border">
              {items.map(item => (
                <li key={item.id} className="min-w-0 py-3 [overflow-wrap:anywhere]">
                  <h3 className="font-semibold">{item.title}</h3>
                  <time className="text-xs text-muted-foreground" dateTime={item.createdAt}>{formatDate(item.createdAt, language)}</time>
                  <p className="mt-1 whitespace-pre-line">{item.body}</p>
                </li>
              ))}
            </ul>
          )}
        </>}
      </section>
    </section>
  );
}
