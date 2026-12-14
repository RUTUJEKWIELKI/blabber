import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls, panelCls } from "@/components/admin/shared";
import { inviteStateKey } from "@/lib/beta7";
import { formatDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const primaryCls =
  "inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const ghostCls =
  "inline-flex min-h-11 items-center rounded-control border border-border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Admin Beta tab (Etap Beta 7): invites, waitlist, feedback triage. */
export function AdminBetaTab() {
  const { t, language, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries();
  const onError = () => toast.error(t("beta7.adminError"));

  const stats = useQuery(trpc.beta.adminStats.queryOptions());
  const invites = useQuery(trpc.beta.adminListInvites.queryOptions({ limit: 50, offset: 0 }));
  const waitlist = useQuery(trpc.beta.adminListWaitlist.queryOptions({ limit: 50, offset: 0 }));
  const feedback = useQuery(trpc.beta.adminListFeedback.queryOptions({ limit: 50, offset: 0 }));

  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState(1);
  const [expiresDays, setExpiresDays] = useState("");

  const createInvite = useMutation(
    trpc.beta.adminCreateInvite.mutationOptions({
      onSuccess: async () => {
        setLabel("");
        await invalidate();
      },
      onError,
    }),
  );
  const revokeInvite = useMutation(
    trpc.beta.adminRevokeInvite.mutationOptions({ onSuccess: invalidate, onError }),
  );
  const setWaitlist = useMutation(
    trpc.beta.adminSetWaitlistStatus.mutationOptions({
      onSuccess: async (data) => {
        if (data.status === "invited") {
          toast.success(t(data.emailed ? "beta7.adminInviteEmailed" : "beta7.adminInviteNotEmailed"));
        }
        await invalidate();
      },
      onError,
    }),
  );
  const setFeedback = useMutation(
    trpc.beta.adminSetFeedbackStatus.mutationOptions({ onSuccess: invalidate, onError }),
  );

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success(t("beta7.adminCopied"));
    } catch {
      toast.error(t("beta7.adminError"));
    }
  };

  const statItems: Array<{ labelKey: MessageKey; value: number | undefined }> = [
    { labelKey: "beta7.adminStatsInvites", value: stats.data?.invites },
    { labelKey: "beta7.adminStatsRedeemed", value: stats.data?.redemptions },
    { labelKey: "beta7.adminStatsWaiting", value: stats.data?.waiting },
    { labelKey: "beta7.adminStatsFeedback", value: stats.data?.feedbackOpen },
  ];

  return (
    <div className="space-y-5">
      <section className={panelCls}>
        <h2 className="font-display text-xl font-semibold tracking-tight">{t("beta7.adminTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground" role="status">
          {t(stats.data?.inviteOnly ? "beta7.adminInviteOnlyOn" : "beta7.adminInviteOnlyOff")}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {statItems.map((item) => (
            <div key={item.labelKey} className="border-t-2 border-border pt-2">
              <dd className="text-2xl font-semibold tabular-nums">
                {item.value === undefined ? "—" : formatNumber(item.value)}
              </dd>
              <dt className="text-sm text-muted-foreground">{t(item.labelKey)}</dt>
            </div>
          ))}
        </dl>
      </section>

      <section className={panelCls}>
        <h2 className="font-display text-xl font-semibold tracking-tight">
          {t("beta7.adminCreateInvite")}
        </h2>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            createInvite.mutate({
              label: label.trim() || undefined,
              maxUses,
              expiresInDays: expiresDays ? Number(expiresDays) : undefined,
            });
          }}
        >
          <label className={`${labelCls} sm:col-span-2`}>
            {t("beta7.adminLabel")}
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} className={inputCls} />
          </label>
          <label className={labelCls}>
            {t("beta7.adminMaxUses")}
            <input
              type="number"
              min={1}
              max={1000}
              value={maxUses}
              onChange={(e) => setMaxUses(Math.max(1, Number(e.target.value) || 1))}
              className={inputCls}
            />
          </label>
          <label className={labelCls}>
            {t("beta7.adminExpiresDays")}
            <input
              type="number"
              min={1}
              max={365}
              value={expiresDays}
              onChange={(e) => setExpiresDays(e.target.value)}
              className={inputCls}
            />
          </label>
          <div className="sm:col-span-4">
            <button type="submit" disabled={createInvite.isPending} className={primaryCls}>
              {t("beta7.adminCreate")}
            </button>
          </div>
        </form>

        {invites.data && invites.data.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">{t("beta7.adminInvitesEmpty")}</p>
        ) : (
          <ul className="mt-4 divide-y divide-border">
            {((invites.data ?? []) as any[]).map((invite: any) => (
              <li key={invite.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <code className="font-mono text-sm font-semibold">{invite.code}</code>
                {invite.label ? <span className="text-sm text-muted-foreground">{invite.label}</span> : null}
                <span className="text-sm text-muted-foreground tabular-nums">
                  {t("beta7.adminUses", {
                    used: formatNumber(invite.usedCount),
                    max: formatNumber(invite.maxUses),
                  })}
                </span>
                <span className="text-sm text-muted-foreground">{t(inviteStateKey(invite.state))}</span>
                {invite.expiresAt ? (
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {formatDateTime(invite.expiresAt, language)}
                  </span>
                ) : null}
                <span className="ml-auto flex gap-1">
                  <button type="button" className={ghostCls} onClick={() => void copyCode(invite.code)}>
                    {t("beta7.adminCopy")}
                  </button>
                  {invite.state === "active" ? (
                    <button
                      type="button"
                      className={ghostCls}
                      disabled={revokeInvite.isPending}
                      onClick={() => revokeInvite.mutate({ id: invite.id })}
                    >
                      {t("beta7.adminRevoke")}
                    </button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={panelCls}>
        <h2 className="font-display text-xl font-semibold tracking-tight">{t("beta7.adminWaitlist")}</h2>
        {waitlist.data && waitlist.data.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">{t("beta7.adminWaitlistEmpty")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {((waitlist.data ?? []) as any[]).map((entry: any) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <span className="text-sm font-semibold">{entry.email}</span>
                <span className="text-sm text-muted-foreground">
                  {t(`beta7.adminWaitlist${entry.status[0].toUpperCase()}${entry.status.slice(1)}` as MessageKey)}
                </span>
                {entry.note ? <span className="text-sm text-muted-foreground">{entry.note}</span> : null}
                {entry.inviteCode ? <code className="font-mono text-sm">{entry.inviteCode}</code> : null}
                <span className="text-sm text-muted-foreground tabular-nums">
                  {formatDateTime(entry.createdAt, language)}
                </span>
                {entry.status === "waiting" ? (
                  <span className="ml-auto flex gap-1">
                    <button
                      type="button"
                      className={ghostCls}
                      disabled={setWaitlist.isPending}
                      onClick={() => setWaitlist.mutate({ id: entry.id, status: "invited" })}
                    >
                      {t("beta7.adminWaitlistInvite")}
                    </button>
                    <button
                      type="button"
                      className={ghostCls}
                      disabled={setWaitlist.isPending}
                      onClick={() => setWaitlist.mutate({ id: entry.id, status: "rejected" })}
                    >
                      {t("beta7.adminWaitlistReject")}
                    </button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={panelCls}>
        <h2 className="font-display text-xl font-semibold tracking-tight">{t("beta7.adminFeedback")}</h2>
        {feedback.data && feedback.data.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">{t("beta7.adminFeedbackEmpty")}</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {((feedback.data ?? []) as any[]).map((item: any) => (
              <li key={item.id} className="py-3">
                <p className="flex flex-wrap gap-x-3 text-sm">
                  <span className="font-semibold">
                    {t(
                      item.category === "bug"
                        ? "beta7.feedbackBug"
                        : item.category === "idea"
                          ? "beta7.feedbackIdea"
                          : item.category === "question"
                            ? "beta7.feedbackQuestion"
                            : "beta7.feedbackOther",
                    )}
                  </span>
                  <span className="text-muted-foreground">
                    {t(`beta7.adminFeedback${item.status[0].toUpperCase()}${item.status.slice(1)}` as MessageKey)}
                  </span>
                  {item.author ? (
                    <span className="text-muted-foreground">
                      {item.author.username ? `@${item.author.username}` : item.author.email}
                    </span>
                  ) : null}
                  {item.pagePath ? <code className="font-mono text-muted-foreground">{item.pagePath}</code> : null}
                  <span className="text-muted-foreground tabular-nums">
                    {formatDateTime(item.createdAt, language)}
                  </span>
                </p>
                <p className="mt-1 text-sm leading-6 whitespace-pre-wrap">{item.message}</p>
                {item.status !== "closed" ? (
                  <p className="mt-2 flex gap-1">
                    {item.status === "open" ? (
                      <button
                        type="button"
                        className={ghostCls}
                        disabled={setFeedback.isPending}
                        onClick={() => setFeedback.mutate({ id: item.id, status: "reviewed" })}
                      >
                        {t("beta7.adminMarkReviewed")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={ghostCls}
                      disabled={setFeedback.isPending}
                      onClick={() => setFeedback.mutate({ id: item.id, status: "closed" })}
                    >
                      {t("beta7.adminMarkClosed")}
                    </button>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
