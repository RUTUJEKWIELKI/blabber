import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Bot, CalendarDays, CircuitBoard, Link2, Settings2, UserRound } from "lucide-react";
import { useState } from "react";

import { BotChat } from "@/components/BotChat";
import SocialAppShell from "@/components/social-app-shell";
import { authClient } from "@/lib/auth-client";
import { formatDate } from "@/lib/format";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpcClient } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/bots/$botId")({
  component: BotProfilePage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "botAccounts.pageTitle") }] }),
});

function BotProfilePage() {
  const { t } = useI18n();
  const { botId } = Route.useParams();
  const { session } = Route.useRouteContext();
  const viewerId = session.data!.user.id;
  const live = authClient.useSession();

  return (
    <SocialAppShell>
      <article className="mx-auto min-w-0 max-w-3xl wrap-anywhere py-3 sm:py-5">
        <Link to="/home" className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowLeft aria-hidden="true" className="size-4" />
          {t("common.backHome")}
        </Link>
        {live.isPending ? (
          <p role="status">{t("common.checkingSession")}</p>
        ) : live.data?.user.id === viewerId ? (
          <BotProfile key={JSON.stringify([viewerId, botId])} viewerId={viewerId} botId={botId} />
        ) : (
          <p role="alert">{t("error.authRequired")}</p>
        )}
      </article>
    </SocialAppShell>
  );
}

function BotProfile({ viewerId, botId }: { viewerId: string; botId: string }) {
  const { t, language } = useI18n();
  const [notice, setNotice] = useState<MessageKey | null>(null);
  // A profile may be unavailable to a different viewer or after a block.
  const profile = useQuery({
    queryKey: ["botProfile", viewerId, botId],
    queryFn: ({ signal }) => trpcClient.botAccount.get.query({ id: botId }, { signal }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const bot = profile.data;

  if (profile.isPending) return <p role="status">{t("common.loading")}</p>;
  const owner = Boolean(bot?.canManage && bot.owner?.id === viewerId);
  if (profile.isError || !bot || bot.id !== botId || (!bot.enabled && !owner)) {
    return (
      <section role="alert" className="rounded-2xl border border-border bg-card p-6 text-center">
        <h1 className="text-lg font-semibold">{t("botAccounts.unavailable")}</h1>
        <Button className="mt-4" disabled={profile.isFetching} onClick={() => void profile.refetch()}>
          {t("common.tryAgain")}
        </Button>
      </section>
    );
  }

  async function copyProfile() {
    try {
      await navigator.clipboard.writeText(location.origin + "/bots/" + encodeURIComponent(botId));
      setNotice("account.copied");
    } catch {
      setNotice("share.couldNotCopy");
    }
  }

  return (
    <>
      <header className="mb-5 overflow-hidden rounded-3xl border border-border bg-card shadow-(--shadow-card)">
        <section className="relative isolate flex flex-wrap items-center gap-x-4 gap-y-3 bg-accent px-4 py-4 sm:px-6 sm:py-5">
          <CircuitBoard aria-hidden="true" strokeWidth={0.6} className="pointer-events-none absolute top-0 right-0 -z-10 h-full w-auto max-w-1/2 text-primary-text opacity-10" />
          <Bot aria-hidden="true" strokeWidth={1.6} className="size-12 shrink-0 rounded-xl border border-border bg-card p-2.5 text-primary-text shadow-sm sm:size-14 sm:p-3" />
          <hgroup className="min-w-0 grow basis-40">
            <p className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wider uppercase">
              <strong className="rounded-md border border-border bg-card px-2 py-1 text-primary-text">{t("botAccounts.label")}</strong>
              {t(bot.enabled ? "botAccounts.enabled" : "botAccounts.disabled")}
            </p>
            <h1 className="mt-1.5 wrap-anywhere text-2xl leading-tight font-bold tracking-tight sm:text-3xl" dir="auto">{bot.name}</h1>
            <p className="mt-1 font-mono text-sm text-muted-foreground" dir="ltr" translate="no">@{bot.handle}</p>
          </hgroup>
        </section>

        <section className="space-y-4 p-5 text-sm sm:px-7">
          {bot.bio && <p className="text-base leading-6 whitespace-pre-wrap" dir="auto">{bot.bio}</p>}
          <ul className="grid gap-3 sm:grid-cols-2">
            <li>
              <h2 className="flex items-center gap-1.5 text-muted-foreground">
                <UserRound aria-hidden="true" className="size-4" />
                {t("botAccounts.owner")}
              </h2>
              <p className="mt-1 font-medium">
                {bot.owner ? (
                  <Link to="/users/$userId" params={{ userId: bot.owner.id }} className="rounded-md text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                    <bdi>{bot.owner.name}</bdi>{bot.owner.username && <> <bdi dir="ltr">@{bot.owner.username}</bdi></>}
                  </Link>
                ) : t("botAccounts.ownerHidden")}
              </p>
            </li>
            <li>
              <h2 className="flex items-center gap-1.5 text-muted-foreground">
                <CalendarDays aria-hidden="true" className="size-4" />
                {t("botAccounts.created")}
              </h2>
              <p className="mt-1 font-medium">{formatDate(bot.createdAt, language)}</p>
            </li>
          </ul>
          {!bot.enabled && <p className="leading-6 text-muted-foreground">{t("botAccounts.preview")}</p>}
          <footer className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            {bot.enabled && (
              <Button variant="outline" type="button" onClick={() => void copyProfile()}>
                <Link2 aria-hidden="true" />{t("share.copyLink")}
              </Button>
            )}
            {owner && (
              <Link to="/developers" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-semibold text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                <Settings2 className="size-4" aria-hidden="true" />{t("botAccounts.manage")}
              </Link>
            )}
            {notice && <small className="text-sm" role="status">{t(notice)}</small>}
          </footer>
        </section>
      </header>
      {bot.enabled && <BotChat botId={bot.id} owner={owner} viewerId={viewerId} />}
    </>
  );
}
