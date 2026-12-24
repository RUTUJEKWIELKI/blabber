import { CreateDisclosure } from "@/components/create-disclosure";
import { motionScrollBehavior, pageScroller } from "@/lib/page-scroll";
import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, ChevronLeft, ChevronRight, Download, History } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyBox, ErrorLine, inputCls, labelCls, LoadingLine, panelCls } from "@/components/extras/shared";
import { UserAvatar } from "@/components/user-avatar";
import { calendarGrid, downloadJson, journalDayCounts } from "@/lib/beta5";
import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";
import { RichText } from "@/components/rich-text";

type Scope = "mine" | "shared" | "public";
type Visibility = "private" | "followers" | "public";

export function CommonJournal() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const now = new Date();
  const [scope, setScope] = useState<Scope>("mine");
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth() + 1);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [mood, setMood] = useState("");
  const [entryDate, setEntryDate] = useState(now.toISOString().slice(0, 10));
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [sharedWith, setSharedWith] = useState("");

  const entries = useQuery(trpc.beta5.journalList.queryOptions({ scope, year, month }));
  const save = useMutation(trpc.beta5.journalSave.mutationOptions({
    onSuccess: () => {
      toast.success(t("beta5.saved"));
      setEditingId(null); setTitle(""); setBody(""); setMood(""); setSharedWith("");
      invalidate();
    },
    onError,
  }));
  const remove = useMutation(trpc.beta5.journalDelete.mutationOptions({ onSuccess: invalidate, onError }));
  const exportQuery = useQuery({
    ...trpc.beta5.journalExport.queryOptions(),
    enabled: false,
  });

  const counts = journalDayCounts(entries.data ?? [], year, month);
  const monthName = new Intl.DateTimeFormat(language, { month: "long", year: "numeric", timeZone:"UTC" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
  const shiftMonth = (delta: number) => {
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    setYear(next.getUTCFullYear());
    setMonth(next.getUTCMonth() + 1);
  };
  const weekdayNames = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(language, { weekday: "short", timeZone:"UTC" })
      .format(new Date(Date.UTC(2026, 11, 14 + i))));

  return (
    <div className="space-y-6">
      <CreateDisclosure open={editorOpen} onOpenChange={setEditorOpen} label={editingId ? t("common.edit") : t("beta5.journalNew")} panelClassName="mt-3">
      <form className={panelCls}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            ...(editingId ? { id: editingId } : {}),
            title: title.trim(), body: body.trim(),
            ...(mood.trim() ? { mood: mood.trim() } : {}),
            entryDate: new Date(`${entryDate}T12:00:00Z`).toISOString(),
            visibility,
            sharedWith: sharedWith.split(",").map((s) => s.trim()).filter(Boolean),
          });
        }}>
        <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
          <BookOpen className="size-5 text-primary-text" aria-hidden="true" /> {t("beta5.journalNew")}
        </h2>
        <label className={`${labelCls} mt-3`}>{t("beta5.journalTitleField")}
          <input value={title} onChange={(e) => setTitle(e.target.value)}
            required maxLength={140} className={inputCls} />
        </label>
        <label className={`${labelCls} mt-3`}>{t("beta5.journalBody")}
          <textarea value={body} onChange={(e) => setBody(e.target.value)}
            required rows={5} maxLength={10000} className={inputCls} />
        </label>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className={labelCls}>{t("beta5.journalDate")}
            <input type="date" required value={entryDate}
              onChange={(e) => setEntryDate(e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>{t("beta5.journalMood")}
            <input value={mood} onChange={(e) => setMood(e.target.value)}
              maxLength={40} className={inputCls} />
          </label>
          <label className={labelCls}>{t("beta5.journalVisibility")}
            <Select value={visibility}
              onChange={(e) => setVisibility(e.target.value as Visibility)} className={inputCls}>
              <option value="private">{t("beta5.journalPrivate")}</option>
              <option value="followers">{t("beta5.journalFollowers")}</option>
              <option value="public">{t("beta5.journalPublic")}</option>
            </Select>
          </label>
        </div>
        <label className={`${labelCls} mt-3`}>{t("beta5.journalSharedWith")}
          <input value={sharedWith} onChange={(e) => setSharedWith(e.target.value)} className={inputCls} />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={save.isPending}>
            {editingId ? t("common.save") : t("beta5.create")}
          </Button>
          {editingId && (
            <Button type="button" variant="ghost" className="min-h-11 rounded-full font-semibold"
              onClick={() => { setEditingId(null); setTitle(""); setBody(""); }}>
              {t("common.cancel")}
            </Button>
          )}

        </div>
      </form>
      </CreateDisclosure>

      <section className={panelCls} aria-label={t("beta5.journalCalendar")}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[17px] leading-6 font-semibold">
            {t("beta5.journalCalendar")} · {monthName}
          </h2>
          <div className="flex gap-1">
            <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 rounded-full font-semibold"
              aria-label={t("beta5.prevMonth")} onClick={() => shiftMonth(-1)}>
              <ChevronLeft className="size-5" aria-hidden="true" />
            </Button>
            <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 rounded-full font-semibold"
              aria-label={t("beta5.nextMonth")} onClick={() => shiftMonth(1)}>
              <ChevronRight className="size-5" aria-hidden="true" />
            </Button>
          </div>
        </div>
        <table className="cd-calendar mt-3 w-full table-fixed text-center text-sm">
          <thead>
            <tr>{weekdayNames.map((name) => (
              <th key={name} scope="col" className="py-1 font-medium text-muted-foreground">{name}</th>
            ))}</tr>
          </thead>
          <tbody>
            {calendarGrid(year, month).map((week, wi) => (
              <tr key={wi}>
                {week.map((day, di) => (
                  <td key={di} className="py-1">
                    {day > 0 && (
                      <span className={`inline-flex max-w-full size-9 items-center justify-center rounded-full tabular-nums ${counts.has(day) ? "bg-accent font-semibold" : "text-muted-foreground"}`}
                        aria-label={counts.has(day) ? `${day}: ${counts.get(day)}` : String(day)}>
                        {day}
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 border-t border-border pt-3">
          <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold"
            disabled={exportQuery.isFetching}
            onClick={() => void exportQuery.refetch().then((result) => {
              if (result.data) downloadJson("incommon-journal.json", result.data);
            })}>
            <Download className="size-4" aria-hidden="true" /> {t("beta5.journalExport")}
          </Button>
        </div>
      </section>

      <div>
        <div className="flex flex-wrap gap-1" role="tablist" aria-label={t("beta5.tabJournal")}>
          {([
            ["mine", t("beta5.journalScopeMine")],
            ["shared", t("beta5.journalScopeShared")],
            ["public", t("beta5.journalScopePublic")],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={scope === id}
              onClick={() => setScope(id)}
              className={`min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${scope === id ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        {entries.isPending ? <LoadingLine /> : entries.isError ? <div className="mt-3"><ErrorLine /></div>
          : !entries.data?.length ? <div className="mt-3"><EmptyBox>{t("beta5.journalEmpty")}</EmptyBox></div>
          : (
            <ul className="mt-3 space-y-3">
              {entries.data.map((entry) => (
                <li key={entry.id} className={panelCls}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[17px] leading-6 font-semibold">{entry.title}</p>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {formatDate(entry.entryDate, language)}
                        {entry.mood ? ` · ${entry.mood}` : ""}
                        {" · "}
                        {entry.visibility === "private" ? t("beta5.journalPrivate")
                          : entry.visibility === "followers" ? t("beta5.journalFollowers")
                          : t("beta5.journalPublic")}
                      </p>
                    </div>
                    {entry.author && !entry.mine && (
                      <Link to="/users/$userId" params={{ userId: entry.author.id }}
                        className="flex shrink-0 items-center gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
                        <UserAvatar name={entry.author.name} image={entry.author.image} size="sm" />
                        <span className="text-sm font-medium">{entry.author.name}</span>
                      </Link>
                    )}
                  </div>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">{entry.body}</p>
                  {entry.mine && (
                    <div className="mt-3 flex gap-2">
                      <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold"
                        onClick={() => {
                          setEditorOpen(true);
                          setEditingId(entry.id);
                          setTitle(entry.title);
                          setBody(entry.body);
                          setMood(entry.mood ?? "");
                          setEntryDate(entry.entryDate.slice(0, 10));
                          setVisibility(entry.visibility as Visibility);
                          setSharedWith(entry.sharedWith.join(", "));
                          pageScroller().scrollTo({ top: 0, behavior: motionScrollBehavior() });
                        }}>
                        {t("common.edit")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="min-h-11 text-destructive rounded-full font-semibold"
                        onClick={() => remove.mutate({ id: entry.id })}>
                        {t("common.delete")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  );
}

/* ---------------- Common Rewind ---------------- */

export function CommonRewind() {
  const { t, language } = useI18n();
  const now = new Date();
  const [kind, setKind] = useState<"month" | "year">("year");
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth() + 1);
  const rewind = useQuery(trpc.beta5.rewind.queryOptions({ kind, year, month }));
  const maxMonthPosts = Math.max(1, ...(rewind.data?.postsByMonth ?? []).map((m) => m.count));
  const monthName = (value: number) =>
    new Intl.DateTimeFormat(language, { month: "long" })
      .format(new Date(Date.UTC(2026, value - 1, 1)));

  const stats = rewind.data ? [
    [t("extras.wrappedPosts"), rewind.data.posts],
    [t("extras.wrappedLikesGiven"), rewind.data.likesGiven],
    [t("extras.wrappedLikesReceived"), rewind.data.likesReceived],
    [t("extras.wrappedFollowersGained"), rewind.data.followers],
    [t("extras.wrappedFollowingGained"), rewind.data.following],
    [t("extras.wrappedActiveDays"), rewind.data.activeDays],
    [t("extras.wrappedBookmarks"), rewind.data.bookmarks],
    [t("extras.wrappedReposts"), rewind.data.reposts],
    [t("beta5.rewindJournal"), rewind.data.journalEntries],
    [t("beta5.rewindChallenges"), rewind.data.challengesJoined],
  ] as const : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex gap-1" role="tablist" aria-label={t("beta5.tabRewind")}>
          {([["month", t("beta5.rewindMonth")], ["year", t("beta5.rewindYear")]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={kind === id}
              onClick={() => setKind(id)}
              className={`min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${kind === id ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        <label className={labelCls}>{t("beta5.rewindYear")}
          <input type="number" min={2020} max={2100} value={year}
            onChange={(e) => setYear(Number(e.target.value))} className={inputCls} />
        </label>
        {kind === "month" && (
          <label className={labelCls}>{t("beta5.rewindMonth")}
            <Select value={month} onChange={(e) => setMonth(Number(e.target.value))} className={inputCls}>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((value) => (
                <option key={value} value={value}>{monthName(value)}</option>
              ))}
            </Select>
          </label>
        )}
      </div>

      {rewind.isPending ? <LoadingLine /> : rewind.isError || !rewind.data ? <ErrorLine /> : (
        <>
          <section className={panelCls} aria-label={t("beta5.tabRewind")}>
            <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
              <History className="size-5 text-primary-text" aria-hidden="true" />
              {kind === "month" ? `${monthName(month)} ${year}` : year}
            </h2>
            {rewind.data.posts === 0 && rewind.data.activeDays === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">{t("extras.wrappedEmpty")}</p>
            ) : (
              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {stats.map(([label, value]) => (
                  <div key={label} className="rounded-2xl border border-border px-3 py-2">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section className={panelCls} aria-label={t("extras.wrappedTopHashtags")}>
            <h2 className="text-[17px] leading-6 font-semibold">{t("extras.wrappedTopHashtags")}</h2>
            {rewind.data.topHashtags.length === 0
              ? <p className="mt-2 text-sm text-muted-foreground">{t("extras.wrappedNoHashtags")}</p>
              : <ul className="mt-2 flex flex-wrap gap-1">
                  {rewind.data.topHashtags.map(({ tag, count }) => (
                    <li key={tag}>
                      <Link to="/tags/$tag" params={{ tag }}
                        className="inline-flex min-h-11 items-center rounded-full border border-border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
                        #{tag} <span className="ml-1 text-muted-foreground">{count}</span>
                      </Link>
                    </li>
                  ))}
                </ul>}
            {rewind.data.mostLikedPost && (
              <div className="mt-4 border-t border-border pt-3">
                <h3 className="text-sm font-semibold">{t("extras.wrappedMostLiked")}</h3>
                <Link to="/posts/$postId" params={{ postId: rewind.data.mostLikedPost.id }}
                  className="mt-1 block rounded-xl text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                  <RichText content={rewind.data.mostLikedPost.content} mode="snippet" />
                </Link>
                <p className="mt-1 text-xs text-muted-foreground">
                  ♥ {rewind.data.mostLikedPost.likeCount}
                </p>
              </div>
            )}
          </section>

          {kind === "year" && rewind.data.postsByMonth.length > 0 && (
            <section className={panelCls} aria-label={t("beta5.rewindByMonth")}>
              <h2 className="text-[17px] leading-6 font-semibold">{t("beta5.rewindByMonth")}</h2>
              <ul className="mt-3 space-y-2">
                {rewind.data.postsByMonth.map(({ month: key, count }) => (
                  <li key={key} className="flex items-center gap-3 text-sm">
                    <span className="w-28 shrink-0 truncate">
                      {monthName(Number(key.slice(5, 7)))}
                    </span>
                    <span className="h-3 min-w-4 rounded-full bg-primary"
                      style={{ width: `${Math.max(4, (count / maxMonthPosts) * 50)}%` }}
                      aria-hidden="true" />
                    <span className="tabular-nums text-muted-foreground">{count}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
