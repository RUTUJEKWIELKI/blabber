import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Copy, MailPlus, Sparkles } from "lucide-react";
import { useState } from "react";

import { authClient } from "@/lib/auth-client";
import { formatShortDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc, trpcClient } from "@/utils/trpc";

export function CommunityInvites({ ownerId }: { ownerId: string }) {
  const session = authClient.useSession();
  if (session.isPending || session.data?.user.id !== ownerId) return null;
  return <InvitePanel ownerId={ownerId} key={ownerId} />;
}

function InvitePanel({ ownerId }: { ownerId: string }) {
  const { t, formatNumber, language } = useI18n();
  const [aurora, setAurora] = useState(false);
  const [issued, setIssued] = useState<{ id: string; link: string } | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const query = useQuery({ ...trpc.beta.community.mine.queryOptions({ ownerId }), staleTime: 0 });
  const state = query.data;
  const api = trpcClient.beta.community;

  // Keep the new token out of persisted and shared mutation/query caches.
  async function change(id?: string) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      if (id) {
        await api.revoke.mutate({ ownerId, id });
        if (issued?.id === id) setIssued(null);
        setNotice("community.removed");
      } else {
        const card = await api.issue.mutate({ ownerId, aurora: aurora && !!state?.unlocked });
        const link = new URL("/register", window.location.origin);
        link.searchParams.set("invite_card", "community");
        link.hash = "join=" + card.token;
        setIssued({ id: card.id, link: link.href });
      }
    } catch {
      setNotice("community.failed");
    } finally {
      await query.refetch();
      setBusy(false);
    }
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("account.copied");
    } catch {
      setNotice("share.couldNotCopy");
    }
  }

  const showLink = issued && (busy || query.isError || state?.active.some(row => row.id === issued.id));
  return (
    <section aria-labelledby="invitation-title" className="my-4 min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 shadow-(--shadow-card) sm:p-6">
      <h2 className="flex items-center gap-2 font-semibold" id="invitation-title">
        <MailPlus className="size-5 text-primary-text" aria-hidden="true" />
        {t("community.title")}
      </h2>
      {query.isPending && <p role="status">{t("common.loading")}</p>}
      {query.isError && <p role="alert">{t("community.failed")} <Button type="button" variant="outline" onClick={() => void query.refetch()}>{t("common.tryAgain")}</Button></p>}
      {state && (
        <>
          <p className="text-sm leading-6 text-muted-foreground">{t("community.rules", {
            remaining: formatNumber(state.remaining), limit: formatNumber(state.limit),
          })}</p>
          <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-4 text-sm">
            <label htmlFor="aurora-progress" className="flex flex-wrap items-center gap-2 font-semibold">
              <Sparkles aria-hidden="true" className="size-4 text-primary-text" />
              {t("community.points", { points: formatNumber(state.points), threshold: formatNumber(state.threshold) })}
            </label>
            <progress id="aurora-progress" className="block h-2 w-full accent-primary" max={state.threshold} value={Math.min(state.points, state.threshold)} />
            <p className="leading-6 text-muted-foreground">{t("community.earning")}</p>
            {state.unlocked && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg bg-linear-to-r from-indigo-900 via-violet-800 to-teal-900 px-4 py-2 font-medium text-white">
                <input type="checkbox" className="size-5 shrink-0" checked={aurora} onChange={(event) => setAurora(event.target.checked)} />
                {t("community.aurora")}
              </label>
            )}
          </div>
          {state.closed ? <p role="status">{t("community.closed")}</p>
            : !state.verifiedEmail ? <p role="status">{t("community.verify")}</p>
            : <Button type="button" className="min-h-11 rounded-full" disabled={busy || state.remaining === 0 || query.isError}
                onClick={() => void change()}>{t("community.create")}</Button>}
        </>
      )}
      {issued && showLink && (
        <div className="space-y-3 rounded-xl border border-primary/40 bg-accent p-4 text-sm">
          <p role="status"><strong>#{issued.id.slice(0, 6)}</strong> {t("community.once")}</p>
          <code className="block select-all break-all" dir="ltr" translate="no">{issued.link}</code>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void copy(issued.link)}><Copy aria-hidden="true" />{t("common.copy")}</Button>
            <Button type="button" variant="outline" onClick={() => setIssued(null)}>{t("common.close")}</Button>
          </div>
        </div>
      )}
      {notice && <p role={notice === "community.failed" ? "alert" : "status"} className="text-sm">{t(notice)}</p>}
      {state && state.active.length > 0 && (
        <ul className="divide-y divide-border">
          {state.active.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="flex flex-wrap items-center gap-2">
                {row.aurora && <Sparkles className="size-4" aria-hidden="true" />}
                {t("community.expires", { code: row.id.slice(0, 6), when: formatShortDateTime(row.expiresAt, language) })}
              </span>
              <Button type="button" variant="outline" disabled={busy} onClick={() => void change(row.id)}>
                {t("account.revoke")} #{row.id.slice(0, 6)}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
