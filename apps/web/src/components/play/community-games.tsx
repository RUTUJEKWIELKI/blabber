import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { Textarea } from "@blabber/ui/components/textarea";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Gamepad2, Plus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { useI18n } from "@/lib/i18n";
import { communityGamesCopy } from "@/lib/i18n/community-games";
import { trpcClient } from "@/utils/trpc";

import { MemberGameLaunch, gameDestination } from "./community-game-launch";
import { CommunityGameReport } from "./community-game-report";

type Copy = ReturnType<typeof communityGamesCopy>;
type Status = "pending" | "approved" | "rejected" | "removed" | "withdrawn";

function changeError(copy: Copy, error: unknown) {
  const code = (error as {data?: {code?: unknown}} | null)?.data?.code;
  if (code === "BAD_REQUEST") return copy.invalid;
  if (code === "TOO_MANY_REQUESTS") return copy.limit;
  if (code === "CONFLICT") return copy.conflict;
  return copy.failed;
}

function statusLabel(status: string, copy: Copy) {
  const labels = { pending: copy.pending, approved: copy.approved, rejected: copy.rejected, removed: copy.removed, withdrawn: copy.withdrawn } satisfies Record<Status, string>;
  return Object.prototype.hasOwnProperty.call(labels, status) ? labels[status as Status] : null;
}

export function CommunityGames({ ownerId }: { ownerId: string }) {
  // Avoid carrying another signed-in user's form values or private listing state on account switch.
  return <GamesPanel key={ownerId} ownerId={ownerId} />;
}

function GamesPanel({ ownerId }: { ownerId: string }) {
  const { t, language } = useI18n();
  const copy = communityGamesCopy(language);
  const titleId = useId();
  const [panel, setPanel] = useState<"catalog" | "mine" | "form">("catalog");
  const [notice, setNotice] = useState<"submitted" | "withdrawn" | null>(null);
  const [withdrawing, setWithdrawing] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const catalogKey = ["community-games", "directory", ownerId] as const;
  const mineKey = ["community-games", "submissions", ownerId] as const;
  const catalog = useInfiniteQuery({
    queryKey: catalogKey, enabled: panel === "catalog", initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => trpcClient.communityGames.list.query(pageParam ? { cursor: pageParam } : {}, {signal}),
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 0,
  });
  const mine = useInfiniteQuery({
    queryKey: mineKey, enabled: panel === "mine", initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => trpcClient.communityGames.mine.query(pageParam ? { cursor: pageParam } : {}, {signal}),
    getNextPageParam: page => page.nextCursor ?? undefined,
    staleTime: 0, gcTime: 0,
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => trpcClient.communityGames.withdraw.mutate({id}),
    onSuccess: () => {
      setWithdrawing(null); setNotice("withdrawn");
      void queryClient.invalidateQueries({queryKey: mineKey});
      void queryClient.invalidateQueries({queryKey: catalogKey});
    },
    onError: () => { void queryClient.invalidateQueries({queryKey: mineKey}); },
  });
  const changePanel = (view: typeof panel) => {
    setPanel(view); setNotice(null); setWithdrawing(null); withdraw.reset();
  };
  const query = panel === "mine" ? mine : catalog;

  return (
    <section id="community-games" aria-labelledby={titleId} className="cd-catalog min-w-0 scroll-m-4 rounded-2xl border border-border bg-card">
      <header className="grid gap-2 border-b border-border p-4 sm:p-6">
        <h2 id={titleId} className="flex items-center gap-2 text-xl font-semibold"><Gamepad2 aria-hidden="true" className="size-5 text-primary-text" />{copy.title}</h2>
        <p className="max-w-prose text-sm leading-6 text-muted-foreground">{copy.intro}</p>
        <nav className="cd-catalog-tools mt-1 flex flex-wrap gap-2" aria-labelledby={titleId}>
          <Button type="button" size="sm" variant={panel === "catalog" ? "default" : "outline"} aria-pressed={panel === "catalog"} onClick={() => changePanel("catalog")}>{copy.directory}</Button>
          <Button type="button" size="sm" variant={panel === "mine" ? "default" : "outline"} aria-pressed={panel === "mine"} onClick={() => changePanel("mine")}>{copy.manage}</Button>
          <Button type="button" size="sm" variant={panel === "form" ? "default" : "outline"} aria-pressed={panel === "form"} onClick={() => changePanel("form")}><Plus aria-hidden="true" />{copy.submit}</Button>
        </nav>
      </header>
      <section className="grid min-w-0 gap-4 p-4 sm:p-6">
        {notice && <p role="status" className="text-sm font-medium">{notice === "submitted" ? copy.success : copy.withdrawnNotice}</p>}
        {panel === "form" ? <SubmissionForm onSubmitted={() => {
          void queryClient.invalidateQueries({queryKey: mineKey});
          setPanel("mine"); setNotice("submitted");
        }} /> : (
          <>
            {query.isLoading && <p role="status">{t("common.loading")}</p>}
            {query.isError && <p role="alert" className="flex flex-wrap items-center gap-2 text-sm">{copy.failed}
              <Button type="button" variant="outline" onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>{t("common.tryAgain")}</Button></p>}
            {panel === "catalog" && catalog.data && !catalog.isRefetchError && (
              catalog.data.pages.some(page => page.items.length) ?
              <ul className="grid min-w-0 gap-4 sm:grid-cols-2">{catalog.data.pages.flatMap(page => page.items).map(game => (
                <li key={game.id} className="grid min-w-0 content-between gap-4 rounded-xl border border-border bg-background p-4">
                  <header className="grid min-w-0 gap-1">
                    <h3 dir="auto" className="break-words text-base font-semibold">{game.title}</h3>
                    <p dir="auto" className="whitespace-pre-line break-words text-sm leading-6 text-muted-foreground">{game.description}</p>
                  </header>
                  <MemberGameLaunch id={game.id} title={game.title} host={game.host} />
                  <CommunityGameReport id={game.id} title={game.title} />
                </li>
              ))}</ul> : <p className="text-sm text-muted-foreground">{copy.empty}</p>
            )}
            {panel === "mine" && mine.data && !mine.isRefetchError && (
              mine.data.pages.some(page => page.items.length) ?
              <ul className="grid min-w-0 gap-3">{mine.data.pages.flatMap(page => page.items).map(game => (
                <li key={game.id} className="grid min-w-0 gap-2 rounded-control border border-border p-4">
                  <header className="flex flex-wrap items-center justify-between gap-2"><h3 dir="auto" className="break-words font-semibold">{game.title}</h3>
                    <p className="text-sm font-medium text-muted-foreground">{statusLabel(game.status, copy)}</p></header>
                  <p dir="ltr" className="break-all text-sm text-muted-foreground">{game.host}</p>
                  {(game.status === "pending" || game.status === "approved") && (withdrawing === game.id ?
                    <section className="grid gap-2"><p className="text-sm">{copy.confirmWithdraw}</p>
                      <footer className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" disabled={withdraw.isPending} onClick={() => setWithdrawing(null)}>{t("common.cancel")}</Button>
                        <Button type="button" variant="destructive" disabled={withdraw.isPending} onClick={() => withdraw.mutate(game.id)}>{copy.withdraw}</Button>
                      </footer>
                      {withdraw.isError && <p role="alert" className="text-sm">{changeError(copy, withdraw.error)}</p>}
                    </section>
                    : <Button type="button" variant="outline" className="justify-self-start" onClick={() => {withdraw.reset(); setWithdrawing(game.id);}}>{copy.withdraw}</Button>)}
                </li>
              ))}</ul> : <p className="text-sm text-muted-foreground">{copy.mineEmpty}</p>
            )}
            {query.hasNextPage && !query.isError && <Button type="button" variant="outline" disabled={query.isFetching} className="justify-self-start" onClick={() => void query.fetchNextPage()}>{copy.more}</Button>}
          </>
        )}
      </section>
    </section>
  );
}

function SubmissionForm({ onSubmitted }: { onSubmitted: () => void }) {
  const { language } = useI18n();
  const copy = communityGamesCopy(language);
  const prefix = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [invalid, setInvalid] = useState(false);
  const submit = useMutation({
    mutationFn: (input: {title: string; description: string; url: string}) => trpcClient.communityGames.submit.mutate(input),
  });
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submit.isPending) return;
    const destination = gameDestination(url.trim());
    if (!destination || title.trim().length < 2 || description.trim().length < 5) { setInvalid(true); return; }
    setInvalid(false);
    submit.mutate({title: title.trim(), description: description.trim(), url: destination.url}, {onSuccess: onSubmitted});
  }
  return (
    <form onSubmit={send} className="grid min-w-0 gap-2">
      <p className="mb-2 max-w-prose text-sm leading-6 text-muted-foreground">{copy.guide}</p>
      <label htmlFor={prefix + "-title"} className="font-medium">{copy.name}</label>
      <Input id={prefix + "-title"} required minLength={2} maxLength={80} value={title} onChange={e => setTitle(e.target.value)} />
      <label htmlFor={prefix + "-description"} className="mt-1 font-medium">{copy.description}</label>
      <Textarea id={prefix + "-description"} required minLength={5} maxLength={320} value={description} onChange={e => setDescription(e.target.value)} />
      <label htmlFor={prefix + "-url"} className="mt-1 font-medium">{copy.url}</label>
      <Input id={prefix + "-url"} type="url" required maxLength={512} value={url} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" onChange={e => setUrl(e.target.value)} />
      {(invalid || submit.isError) && <p role="alert" className="text-sm">{invalid ? copy.invalid : changeError(copy, submit.error)}</p>}
      <Button type="submit" disabled={submit.isPending} className="mt-2 justify-self-start">{copy.send}</Button>
    </form>
  );
}
