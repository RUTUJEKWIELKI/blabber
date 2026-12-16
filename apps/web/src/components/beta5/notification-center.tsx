import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BellRing, History, Moon, VolumeX } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { ContentTabs } from "@/components/content-tabs";
import { EmptyBox, ErrorLine, inputCls, labelCls, LoadingLine, panelCls } from "@/components/extras/shared";
import { UserAvatar } from "@/components/user-avatar";
import { localMinute, minuteToTime, timeToMinute } from "@/lib/beta5";
import { formatDate, formatDateOnly, formatRelativeTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";
import { RichText } from "@/components/rich-text";

/** Notification type (API enum) -> dictionary verb / group label. */
const TYPE_VERB: Record<string, MessageKey> = {
  LIKE: "notifications.likedPost",
  REPLY: "notifications.repliedPost",
  HELPFUL: "askFeed.alert",
  FOLLOW: "notifications.startedFollowing",
  MENTION: "notifications.mentionedYou",
  QUOTE: "notifications.quotedPost",
  REPOST: "notifications.repostedPost",
  FOLLOW_REQUEST: "notifications.requestedFollow",
  FOLLOW_ACCEPTED: "notifications.acceptedFollow",
};
const TYPE_LABEL: Record<string, MessageKey> = {
  LIKE: "notifications.filterLikes",
  REPLY: "notifications.filterReplies",
  HELPFUL: "askFeed.helpful",
  FOLLOW: "notifications.filterFollows",
  MENTION: "notifications.filterMentions",
  QUOTE: "notifications.filterQuotes",
  REPOST: "notifications.filterReposts",
  FOLLOW_REQUEST: "notifications.filterRequests",
  FOLLOW_ACCEPTED: "notifications.filterAccepted",
};

type Item = {
  id: string; type: string;
  actor: { id: string; name: string; username: string | null; image: string | null };
  post: { id: string; content: string; parentId: string | null } | null;
  threadKey: string | null; readAt: string | null; createdAt: string;
};

/**
 * Notification center panel: type/day groups, snooze, muted threads,
 * read history, quiet hours, weekly digest, search alerts and quick
 * replies. Rendered below the list on /notifications, behind a
 * disclosure toggle (A22).
 */
export function NotificationCenter() {
  const { t, tError, language, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const center = useQuery(trpc.beta5.notifCenter.queryOptions({ localMinute: localMinute() }));
  const [tab, setTab] = useState<"groups" | "snoozed" | "muted" | "history">("groups");
  const [replyFor, setReplyFor] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [quietFrom, setQuietFrom] = useState("");
  const [quietTo, setQuietTo] = useState("");
  const [weeklyDigest, setWeeklyDigest] = useState(false);
  const [digestDay, setDigestDay] = useState(1);
  const [groupByType, setGroupByType] = useState(true);
  const [quickReplies, setQuickReplies] = useState("");

  useEffect(() => {
    const prefs = center.data?.prefs;
    if (!prefs) return;
    setQuietFrom(minuteToTime(prefs.quietStartMin));
    setQuietTo(minuteToTime(prefs.quietEndMin));
    setWeeklyDigest(prefs.weeklyDigest);
    setDigestDay(prefs.digestDay);
    setGroupByType(prefs.groupByType);
    setQuickReplies(prefs.quickReplies.join("\n"));
  }, [center.data?.prefs]);

  const snooze = useMutation(trpc.beta5.notifSnooze.mutationOptions({ onSuccess: invalidate, onError }));
  const unsnooze = useMutation(trpc.beta5.notifUnsnooze.mutationOptions({ onSuccess: invalidate, onError }));
  const muteThread = useMutation(trpc.beta5.notifMuteThread.mutationOptions({ onSuccess: invalidate, onError }));
  const quickReply = useMutation(trpc.beta5.notifQuickReply.mutationOptions({
    onSuccess: () => { toast.success(t("beta5.notifReplySent")); setReplyFor(null); setReplyText(""); invalidate(); },
    onError,
  }));
  const savePrefs = useMutation(trpc.beta5.notifSavePrefs.mutationOptions({
    onSuccess: () => { toast.success(t("beta5.notifPrefsSaved")); invalidate(); },
    onError,
  }));
  const digestRead = useMutation(trpc.beta5.notifDigestRead.mutationOptions({ onSuccess: invalidate, onError }));
  const alertsRead = useMutation(trpc.beta5.searchAlertsRead.mutationOptions({ onSuccess: invalidate, onError }));

  if (center.isPending) return <div className="mt-6"><LoadingLine /></div>;
  if (center.isError || !center.data) return <div className="mt-6"><ErrorLine /></div>;
  const data = center.data;
  // The backend groups by UTC date and uses getUTCDay() for the digest.
  // Localize their labels, not the underlying day, even west of UTC.
  const weekday = new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" });

  const renderItem = (item: Item, extra?: string | null) => (
    <li key={item.id} className="px-4 py-3">
      <div className="flex min-w-0 items-start gap-3">
        <UserAvatar name={item.actor.name} image={item.actor.image} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <Link to="/users/$userId" params={{ userId: item.actor.id }} className="font-semibold underline-offset-4 hover:underline">
              {item.actor.name}
            </Link>{" "}
            <span className="text-muted-foreground">
              {t(TYPE_VERB[item.type] ?? "notifications.title")} · {formatRelativeTime(item.createdAt, language)}
              {extra ? ` · ${extra}` : ""}
            </span>
          </p>
          {item.post && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground"><RichText content={item.post.content} mode="snippet" /></p>}
          <div className="mt-1 flex flex-wrap gap-1">
            {item.post && (
              <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold"
                onClick={() => { setReplyFor(replyFor === item.id ? null : item.id); }}>
                {t("beta5.notifQuickReply")}
              </Button>
            )}
            <label className="inline-flex min-h-11 min-w-0 flex-wrap items-center gap-1 text-sm text-muted-foreground">
              {t("beta5.notifSnooze")}
              <Select
                aria-label={t("beta5.notifSnooze")}
                className="min-h-11 w-auto rounded-xl border border-border bg-card px-2 text-sm text-foreground"
                defaultValue=""
                onChange={(e) => { if (e.target.value) snooze.mutate({ id: item.id, hours: Number(e.target.value) }); }}
              >
                <option value="">—</option>
                <option value="1">{t("beta5.notifSnooze1h")}</option>
                <option value="8">{t("beta5.notifSnooze8h")}</option>
                <option value="24">{t("beta5.notifSnooze1d")}</option>
              </Select>
            </label>
            {item.threadKey && (
              <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold"
                onClick={() => muteThread.mutate({ threadKey: item.threadKey!, muted: true })}>
                <VolumeX className="size-4" aria-hidden="true" /> {t("beta5.notifMuteThread")}
              </Button>
            )}
          </div>
          {replyFor === item.id && (
            <div className="mt-2">
              <div className="flex flex-wrap gap-1">
                {data.prefs.quickReplies.map((preset) => (
                  <Button key={preset} type="button" size="sm" variant="outline" className="h-auto min-h-11 max-w-full rounded-xl font-semibold wrap-anywhere whitespace-normal"
                    onClick={() => quickReply.mutate({ notificationId: item.id, text: preset })}>
                    {preset}
                  </Button>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  value={replyText} onChange={(e) => setReplyText(e.target.value)}
                  aria-label={t("beta5.notifQuickReply")} className={`${inputCls} min-w-0 flex-1 basis-40`}
                />
                <Button type="button" className="mt-1 min-h-11 shrink-0 rounded-full font-semibold"
                  disabled={!replyText.trim() || quickReply.isPending}
                  onClick={() => quickReply.mutate({ notificationId: item.id, text: replyText.trim() })}>
                  {t("beta5.notifQuickReply")}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </li>
  );

  return (
    <section aria-label={t("beta5.notifCenter")} className={`mt-6 min-w-0 wrap-anywhere ${panelCls}`}>
      <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
        <BellRing className="size-5 text-primary-text" aria-hidden="true" />
        {t("beta5.notifCenter")}
      </h2>
      {data.quietActive && (
        <p className="mt-2 flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm" role="status">
          <Moon className="size-4 text-primary-text" aria-hidden="true" /> {t("beta5.notifQuietActive")}
        </p>
      )}
      {data.digest && !data.digest.readAt && (
        <div className="mt-3 rounded-xl border border-border px-3 py-2 text-sm">
          <p className="font-semibold">{t("beta5.notifDigestTitle")}</p>
          <p className="text-muted-foreground">{t("contentUi.lastWeek", { notifications: t("contentUi.notifications", { count: data.digest.summary.total }) })}</p>
          <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold"
            onClick={() => digestRead.mutate({ id: data.digest!.id })}>
            {t("notifications.markAsRead")}
          </Button>
        </div>
      )}
      {data.searchAlerts.length > 0 && (
        <div className="mt-3 rounded-xl border border-border px-3 py-2 text-sm">
          <p className="font-semibold">{t("beta5.notifSearchAlerts")}</p>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            {data.searchAlerts.map((alert) => (
              <li key={alert.id}>{t("contentUi.newResults", { count: alert.newCount, query: alert.query })}</li>
            ))}
          </ul>
          <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold"
            onClick={() => alertsRead.mutate()}>
            {t("notifications.markAllRead")}
          </Button>
        </div>
      )}

      <ContentTabs
        label={t("beta5.notifCenter")}
        panelId="notification-center"
        active={tab}
        onChange={setTab}
        className="mt-4"
        tabs={[
          { id: "groups", label: t("beta5.notifGrouped") },
          { id: "snoozed", label: `${t("beta5.notifSnoozed")} (${formatNumber(data.snoozed.length)})` },
          { id: "muted", label: `${t("beta5.notifMutedThreads")} (${formatNumber(data.muted.length)})` },
          { id: "history", label: t("beta5.notifHistory") },
        ]}
      />

      <div id="notification-center" role="tabpanel" aria-labelledby={`notification-center-${tab}`} className="mt-3 min-w-0 wrap-anywhere">
        {tab === "groups" && (
          data.groups.length === 0 ? <EmptyBox>{t("beta5.notifGrouped")}</EmptyBox> : (
            <div className="space-y-4">
              {data.groups.map((group) => (
                <section key={group.key} aria-label={`${t(TYPE_LABEL[group.type] ?? "notifications.title")} ${formatDateOnly(group.day, language)}`}>
                  <h3 className="text-sm font-semibold">
                    {t(TYPE_LABEL[group.type] ?? "notifications.title")} · {formatDateOnly(group.day, language)}{" "}
                    <span className="font-normal text-muted-foreground">
                      {t("contentUi.notifications", { count: group.count })}
                    </span>
                  </h3>
                  <ul className="mt-1 divide-y divide-border rounded-2xl border border-border">
                    {group.items.map((item) => renderItem(item))}
                  </ul>
                </section>
              ))}
            </div>
          )
        )}
        {tab === "snoozed" && (
          data.snoozed.length === 0 ? <EmptyBox>{t("beta5.notifSnoozed")}</EmptyBox> : (
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {data.snoozed.map((item) => (
                <div key={item.id}>
                  {renderItem(item, item.snoozedUntil ? formatRelativeTime(item.snoozedUntil, language) : null)}
                  <div className="px-4 pb-3">
                    <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold"
                      onClick={() => unsnooze.mutate({ id: item.id })}>
                      {t("beta5.notifUnsnooze")}
                    </Button>
                  </div>
                </div>
              ))}
            </ul>
          )
        )}
        {tab === "muted" && (
          <>
            {data.mutedThreads.length > 0 && (
              <ul className="mb-3 flex flex-wrap gap-1">
                {data.mutedThreads.map((mute) => (
                  <li key={mute.threadKey}>
                    <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold"
                      onClick={() => muteThread.mutate({ threadKey: mute.threadKey, muted: false })}>
                      {t("beta5.notifUnmuteThread")} · {formatDate(mute.createdAt, language)}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {data.muted.length === 0 ? <EmptyBox>{t("beta5.notifMutedThreads")}</EmptyBox> : (
              <ul className="divide-y divide-border rounded-2xl border border-border">
                {data.muted.map((item) => renderItem(item))}
              </ul>
            )}
          </>
        )}
        {tab === "history" && (
          data.history.length === 0 ? (
            <EmptyBox><History className="mx-auto mb-2 size-5" aria-hidden="true" />{t("beta5.notifHistory")}</EmptyBox>
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {data.history.map((item) => renderItem(item))}
            </ul>
          )
        )}
      </div>

      <form
        className="mt-6 border-t border-border pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          savePrefs.mutate({
            quietStartMin: timeToMinute(quietFrom),
            quietEndMin: timeToMinute(quietTo),
            weeklyDigest, digestDay, groupByType,
            quickReplies: quickReplies.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 6),
          });
        }}
      >
        <h3 className="text-base font-semibold">{t("beta5.notifQuiet")}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>{t("beta5.notifQuietFrom")}
            <input type="time" value={quietFrom} onChange={(e) => setQuietFrom(e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>{t("beta5.notifQuietTo")}
            <input type="time" value={quietTo} onChange={(e) => setQuietTo(e.target.value)} className={inputCls} />
          </label>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{t("beta5.notifQuietOff")}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={weeklyDigest} onChange={(e) => setWeeklyDigest(e.target.checked)} className="size-4 accent-primary" />
            {t("beta5.notifWeeklyDigest")}
          </label>
          <label className={labelCls}>{t("beta5.notifDigestDay")}
            <Select aria-label={t("beta5.notifDigestDay")} value={digestDay} onChange={(e) => setDigestDay(Number(e.target.value))} className={inputCls}>
              {[0, 1, 2, 3, 4, 5, 6].map((day) => (
                <option key={day} value={day}>{weekday.format(Date.UTC(2026, 11, 13 + day))}</option>
              ))}
            </Select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={groupByType} onChange={(e) => setGroupByType(e.target.checked)} className="size-4 accent-primary" />
            {t("beta5.notifGroupByType")}
          </label>
        </div>
        <label className={`${labelCls} mt-3`}>{t("beta5.notifQuickReplies")}
          <textarea value={quickReplies} onChange={(e) => setQuickReplies(e.target.value)}
            rows={3} className={inputCls} aria-describedby="beta5-quick-hint" />
        </label>
        <p id="beta5-quick-hint" className="mt-1 text-xs text-muted-foreground">{t("beta5.notifQuickRepliesHint")}</p>
        <Button type="submit" className="mt-3 min-h-11 rounded-full font-semibold" disabled={savePrefs.isPending}>
          {savePrefs.isPending ? t("common.saving") : t("common.save")}
        </Button>
      </form>
    </section>
  );
}
