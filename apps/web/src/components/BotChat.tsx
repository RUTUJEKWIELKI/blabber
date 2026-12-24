import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, MessageCircle, RefreshCw, Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { formatShortDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

type Props = { botId: string; owner: boolean; viewerId: string };
const button = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";
const privateQuery = { gcTime: 0, staleTime: 0, retry: false } as const;

export function BotChat(props: Props) {
  // Remount even on an in-place account switch; never share drafts or caches.
  return <Panel {...props} key={JSON.stringify([props.botId, props.viewerId, props.owner])} />;
}

function Panel({ botId, viewerId, owner }: Props) {
  const { t, language } = useI18n();
  const [threadId, select] = useState<string>();
  const [before, page] = useState<string>();
  const listing = owner && !threadId;
  const inbox = useQuery({
    ...trpc.botChat.inbox.queryOptions({ botId, viewerId, before }),
    ...privateQuery, enabled: listing, refetchInterval: listing && !before ? 30_000 : false,
  });
  return (
    <section className="bot-mail">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Bot aria-hidden="true" size={20} className="text-primary-text" />
          {t(owner ? "botChat.inbox" : "botChat.title")}
        </h2>
        {listing ? (
          <button type="button" className={button} disabled={inbox.isFetching} onClick={() => void inbox.refetch()}>
            <RefreshCw aria-hidden="true" size={14} />{t("home.refresh")}
          </button>
        ) : owner && (
          <button type="button" className={button} onClick={() => select(undefined)}>{t("chat.backToList")}</button>
        )}
      </header>
      <p className="bot-mail-note"><ShieldCheck size={16} aria-hidden="true" />{t(owner ? "botChat.ownerNote" : "botChat.note")}</p>
      {!listing ? (
        <Thread key={threadId} botId={botId} viewerId={viewerId} threadId={threadId} owner={owner} />
      ) : inbox.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : inbox.isError ? (
        <p role="alert">{t("botChat.unavailable")}</p>
      ) : (
        <>
          {!inbox.data.threads.length && <p role="status">{t("botChat.empty")}</p>}
          <ul className="divide-y divide-border">
            {inbox.data.threads.map((row) => (
              <li key={row.threadId}>
                <button type="button" onClick={() => select(row.threadId)}
                  className="flex min-h-12 w-full flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="inline-flex min-w-0 items-center gap-2 font-mono text-sm"><MessageCircle size={16} aria-hidden="true"/>#{row.threadId.slice(0, 8)}</span>
                  {row.canReply && <span className="text-sm font-semibold text-primary-text">{t("chat.reply")}</span>}
                  <time className="text-xs text-muted-foreground" dateTime={row.updatedAt}>{formatShortDateTime(row.updatedAt, language)}</time>
                </button>
              </li>
            ))}
          </ul>
          <Paging before={before} next={inbox.data.next} page={page} />
        </>
      )}
    </section>
  );
}

function Paging({ before, next, page }: {
  before?: string; next: string | null; page: (before?: string) => void;
}) {
  const { t } = useI18n();
  return before || next ? (
    <div className="my-2 flex flex-wrap gap-2">
      {before && <button type="button" className={button} onClick={() => page()}>{t("botChat.latest")}</button>}
      {next && <button type="button" className={button} onClick={() => page(next)}>{t("botChat.older")}</button>}
    </div>
  ) : null;
}

function Thread({ botId, viewerId, owner, threadId }: Props & { threadId?: string }) {
  const { t, language } = useI18n();
  const [draft, setDraft] = useState("");
  const [before, page] = useState<string>();
  const [reportId, confirmReport] = useState<string>();
  const [notice, setNotice] = useState<MessageKey>();
  const list = useRef<HTMLOListElement>(null);
  const target = { botId, viewerId, threadId };
  const history = useQuery({
    ...trpc.botChat.history.queryOptions({ ...target, before }),
    ...privateQuery, refetchInterval: before ? false : 15_000,
  });
  const data = history.data;
  const refresh = () => history.refetch();
  const onError = () => { setNotice("botChat.failed"); void refresh(); };
  const send = useMutation(trpc.botChat.send.mutationOptions({
    gcTime: 0, retry: false, onError,
    onSuccess: async () => { setDraft(""); await refresh(); },
  }));
  const block = useMutation(trpc.botChat.setBlocked.mutationOptions({
    gcTime: 0, retry: false, onError,
    onSuccess: async () => { setDraft(""); await refresh(); },
  }));
  const report = useMutation(trpc.botChat.report.mutationOptions({
    gcTime: 0, retry: false, onError,
    onSuccess: () => { confirmReport(undefined); setNotice("extras.reportSent"); },
  }));
  const busy = send.isPending || block.isPending || report.isPending;
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [data?.messages[0]?.id]);
  if (history.isPending) return <p role="status">{t("common.loading")}</p>;
  if (history.isError || !data) return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
      {t("botChat.unavailable")}
      <button type="button" className={button} onClick={() => { page(undefined); void refresh(); }}>{t("common.tryAgain")}</button>
    </div>
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={button} disabled={history.isFetching} onClick={() => void refresh()}>
          <RefreshCw aria-hidden="true" size={14} />{t("home.refresh")}
        </button>
        {data.threadId && !before && (
          <button type="button" className={button} disabled={busy}
            onClick={() => { setNotice(undefined); block.mutate({ ...target, blocked: !data.blocked }); }}>
            {t(data.blocked ? "botChat.unblock" : "botChat.block")}
          </button>
        )}
      </div>
      <Paging before={before} next={data.next} page={(cursor) => { confirmReport(undefined); page(cursor); }} />
      <ol ref={list} aria-label={t("chat.title")} className="bot-mail-stream">
        {[...data.messages].reverse().map((message) => {
          const mine = owner === message.fromBot;
          return (
            <li key={message.id} className={mine ? "min-w-0 justify-self-end" : "min-w-0 justify-self-start"}>
              <div className={`rounded-2xl px-3 py-2 ${mine ? "bg-accent" : "bg-muted"}`}>
                <p className="flex flex-wrap items-center gap-2 text-xs">
                  <strong>{t(message.fromBot ? "botChat.bot" : mine ? "common.you" : "botChat.user")}</strong>
                  <time dateTime={message.createdAt} className="text-muted-foreground">{formatShortDateTime(message.createdAt, language)}</time>
                </p>
                <p dir="auto" className="mt-1 wrap-anywhere whitespace-pre-wrap">{message.content}</p>
              </div>
              {!mine && (reportId === message.id ? (
                <div className="my-1 rounded-xl border border-border p-3 text-sm">
                  <p>{t("botChat.reportNote")}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={button} disabled={busy}
                      onClick={() => report.mutate({ ...target, messageId: message.id })}>{t("botChat.report")}</button>
                    <button type="button" className={button} disabled={busy}
                      onClick={() => confirmReport(undefined)}>{t("common.cancel")}</button>
                  </div>
                </div>
              ) : (
                <button type="button" className="flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:underline"
                  disabled={busy} onClick={() => { setNotice(undefined); confirmReport(message.id); }}>
                  <ShieldAlert aria-hidden="true" size={14} />{t("botChat.report")}
                </button>
              ))}
            </li>
          );
        })}
      </ol>
      {notice && <p role="status" className="my-2 text-sm">{t(notice)}</p>}
      {!before && (data.canSend ? (
        <form className="bot-mail-compose" onSubmit={(event) => {
          event.preventDefault();
          if (!busy && draft.trim()) { setNotice(undefined); send.mutate({ ...target, content: draft.trim() }); }
        }}>
          <textarea maxLength={1500} rows={3} value={draft} dir="auto" disabled={busy}
            aria-label={t("chat.messagePlaceholder")} placeholder={t("chat.messagePlaceholder")}
            className="w-full min-w-0 resize-y rounded-xl border border-border bg-background px-3 py-2 focus-visible:outline-2 focus-visible:outline-ring"
            onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" className={button + " justify-self-end bg-primary text-primary-foreground hover:bg-primary/90"}
            disabled={busy || !draft.trim()}><Send size={15} aria-hidden="true"/>{t(owner ? "botChat.reply" : "chat.send")}</button>
        </form>
      ) : <p role="status" className="text-sm text-muted-foreground">{t("botChat.paused")}</p>)}
    </>
  );
}
