import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight, LockKeyhole, ShieldCheck } from "lucide-react";

import { BrandWordmark } from "@/components/brand-wordmark";
import { formatShortDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { officialInboxCopy, officialReadOnly } from "@/lib/i18n/official-inbox";
import { trpc } from "@/utils/trpc";

type OfficialNotice = { id: string; title: string; body: string; createdAt: string };
function isOfficialNotice(value: unknown): value is OfficialNotice {
  if (typeof value !== "object" || value === null) return false;
  return "id" in value && typeof value.id === "string" &&
    "title" in value && typeof value.title === "string" &&
    "body" in value && typeof value.body === "string" &&
    "createdAt" in value && typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt));
}

function OfficialAvatar() {
  return <img src="/icon.svg" width="44" height="44" alt="" className="size-11 shrink-0 rounded-full border border-border object-cover" />;
}

/** Only this local row can open the system route. A matching display name or
 * logo from the ordinary conversation API never grants the official badge. */
export function OfficialConversationRow({ selected = false }: { selected?: boolean }) {
  const { language } = useI18n();
  const [label] = officialInboxCopy[language];
  return <li className={selected ? "bg-primary/5 p-1" : "p-1"}>
    <Link to="/messages/incommon" aria-current={selected ? "page" : undefined} aria-label={label}
      className="flex min-h-14 min-w-0 items-center gap-3 rounded-xl px-3 py-2 hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring">
      <OfficialAvatar />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5"><BrandWordmark className="text-sm" />
          <ShieldCheck className="size-4 shrink-0 text-primary-text" aria-hidden="true" /></span>
        <span className="block truncate text-sm text-muted-foreground">{label}</span>
      </span>
    </Link>
  </li>;
}

/** A read-only system conversation, never a user or member of a DM.
 * The only data source is the public, permission-checked announcements
 * feed. No message, subscription, delivery/read receipt or presence write. */
export function OfficialInbox() {
  const { t, language } = useI18n();
  const [title, welcome] = officialInboxCopy[language];
  const announcements = useQuery({ ...trpc.admin.listActiveAnnouncements.queryOptions(), staleTime: 0 });
  const data: unknown = announcements.data;
  const items = Array.isArray(data) ? data.filter(isOfficialNotice).sort((a,b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)) : [];

  return <>
    <header className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-3 py-3 sm:px-5">
      <Link to="/messages" aria-label={t("chat.backToList")} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring lg:hidden"><ArrowLeft className="size-5 rtl:rotate-180" aria-hidden="true" /></Link>
      <OfficialAvatar />
      <div className="min-w-0">
        <h1 className="flex items-center gap-2"><BrandWordmark className="text-lg" />
          <ShieldCheck aria-hidden="true" className="size-4 text-primary-text" /></h1>
        <p className="text-sm text-muted-foreground">{title}</p>
      </div>
    </header>
    <section aria-label={title} tabIndex={0} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-secondary/40 p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:p-5">
      <div className="max-w-prose rounded-2xl rounded-ss-sm border border-border bg-card px-4 py-3">
        <p className="text-sm leading-relaxed">{welcome}</p>
        <Link to="/changelog" className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-text underline underline-offset-4">
          {t("beta7.navChangelog")} <ArrowUpRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
      {announcements.isPending && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {announcements.isError ? <p role="status" className="text-sm">{t("error.generic")}{" "}
        <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => void announcements.refetch()}>{t("common.tryAgain")}</button>
      </p> : items.length > 0 && <ol className="max-w-prose space-y-3">
        {items.map(item => <li key={item.id} className="rounded-2xl rounded-ss-sm border border-border bg-card px-4 py-3 text-sm [overflow-wrap:anywhere]">
          <h2 className="font-semibold">{item.title}</h2>
          <p className="mt-1 whitespace-pre-line leading-relaxed">{item.body}</p>
          <time className="mt-2 block text-xs text-muted-foreground" dateTime={item.createdAt}>{formatShortDateTime(item.createdAt, language)}</time>
        </li>)}
      </ol>}
    </section>
    <footer className="flex min-h-12 shrink-0 items-center justify-center gap-2 border-t border-border bg-card px-3 py-2 text-sm text-muted-foreground">
      <LockKeyhole className="size-4 shrink-0" aria-hidden="true" />{officialReadOnly[language]}
    </footer>
  </>;
}
