import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Select } from "@blabber/ui/components/select";
import { Inbox, MessagesSquare, Shield } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";
import { hasMessageShareResume, readMessageShare, takeMessageShare, type MessageShare } from "@/lib/message-share";

import { ContentTabs } from "@/components/content-tabs";
import { chat, type ChatMessage } from "@/components/chat/chat-api";
import { CallHistory, ChatPrivacySettings } from "@/components/chat/chat-settings";
import { ChannelCatalog } from "@/components/chat/channel-catalog";
import { ConversationList } from "@/components/chat/conversation-list";
import { StickerPackShareBanner } from "@/components/chat/etap1-panels";
import { PrivateTokenNotices } from "@/components/chat/private-token-notices";
import { LiveRooms } from "@/components/chat/live-rooms";
import { EmptyState } from "@/components/empty-state";
import { MessagesSkeleton } from "@/components/skeletons";
import SocialAppShell from "@/components/social-app-shell";
import { formatDateTime } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { pilotHomeserver, SECURE_INBOX_PATH } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";

// Index route, sibling of messages.$conversationId — NOT its parent.
// As messages.tsx this page was the parent layout of the thread route
// and, having no <Outlet />, swallowed it: the URL changed to
// /messages/<id> while the list (and "select a conversation") stayed.
export const Route = createFileRoute("/_auth/messages/")({
  component: MessagesPage,
  validateSearch: z.object({
    invite: optionalStringParam(200),
    stickerPack: optionalStringParam(200),
    continueShare: optionalStringParam(20),
  }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.messages") }] }),
});

type View = "conversations" | "catalog" | "live" | "history" | "privacy" | "favorites";

function FavoritesPanel() {
  const { t, language } = useI18n();
  const query = useQuery(chat.listFavorites.queryOptions());
  const items = (query.data?.items ?? query.data ?? []) as (ChatMessage & { conversationId: string })[];
  if (query.isPending) return <MessagesSkeleton />;
  if (query.isError || items.length === 0)
    return <EmptyState illustration="messages" title={t("chat.favoritesEmpty")} />;
  return (
    <ul className="divide-y divide-border">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            to="/messages/$conversationId"
            params={{ conversationId: item.conversationId }}
            className="block px-4 py-3 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="text-sm font-semibold">{item.sender?.name}</span>{" "}
            <span className="text-xs text-muted-foreground">{formatDateTime(item.createdAt, language)}</span>
            <span className="block truncate text-sm text-muted-foreground">
              {item.content ?? item.mediaName ?? t("chat.previewFile")}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function MessagesPage() {
  const { t, language } = useI18n();
  const { session } = Route.useRouteContext();
  const { pathname, searchStr, hash } = useLocation();
  const navigate = useNavigate();
  const [share, setShare] = useState<MessageShare>();
  const { invite, stickerPack } = share ?? {};
  useEffect(() => {
    const direct = readMessageShare(pathname, searchStr, hash);
    const resume = hasMessageShareResume(pathname, searchStr);
    if (!direct && !resume) return;
    // Keep capability strings out of browser history and out of requests
    // other than the intended sticker lookup or explicit Join/Install.
    const pending = resume ? takeMessageShare() : undefined;
    if (direct ?? pending) setShare(direct ?? pending);
    void navigate({ to: "/messages", search: {}, hash: "", replace: true });
  }, [hash, navigate, pathname, searchStr]);
  const myId = session.data?.user.id;
  const [view, setView] = useState<View>("conversations");

  const tabs: { id: View; label: string }[] = [
    { id: "conversations", label: t("chat.title") },
    { id: "catalog", label: t("chat.catalog") },
    { id: "live", label: t("chat.liveRooms") },
    { id: "favorites", label: t("chat.favorites") },
    { id: "history", label: t("chat.callHistory") },
    { id: "privacy", label: t("chat.privacy") },
  ];

  return (
    <SocialAppShell activePage="messages">
      <section className="py-3 sm:py-4">
        <header className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-3 px-1">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary-text"><Inbox className="size-5" aria-hidden="true" /></span>
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("chat.title")}</h1>
              <p className="hidden text-sm text-muted-foreground sm:block">{t("chat.subtitle")}</p>
            </div>
          </div>
          <div className="min-w-0 max-w-full sm:hidden">
            <Select aria-label={t("chat.title")} value={view} onValueChange={value => setView(value as View)}
              className="w-auto max-w-full rounded-xl text-sm font-medium"
              options={tabs.map(tab => ({ value: tab.id, label: tab.label }))} />
          </div>
        </header>
        {pilotHomeserver() && <a href={SECURE_INBOX_PATH} className="mb-3 flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold text-primary-text hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
          <Shield className="size-4 shrink-0" aria-hidden="true" />{secureInboxCopy(language).title}
        </a>}
        {stickerPack && (
          <div className="mt-4">
            <StickerPackShareBanner token={stickerPack} />
          </div>
        )}

        <ContentTabs
          label={t("chat.title")}
          panelId="messages-panel"
          active={view}
          onChange={setView}
          tabs={tabs}
          className="hidden rounded-xl shadow-none sm:flex"
        />

        <div className="mt-3" id="messages-panel" role="tabpanel" aria-labelledby={`messages-panel-${view}`}>
          {view === "conversations" && myId && <PrivateTokenNotices key={myId} userId={myId} />}
          {view === "conversations" && (
            <div className="grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-[clamp(16rem,30%,20rem)_minmax(0,1fr)]">
              <ConversationList key={invite ?? ""} myId={myId} initialInvite={invite} />
              <div className="hidden min-h-[clamp(15rem,45dvh,26rem)] place-content-center justify-items-center gap-3 rounded-xl border border-border bg-card px-6 py-5 text-center lg:grid">
                <MessagesSquare className="box-content size-5 rounded-xl bg-muted p-3 text-primary-text" aria-hidden="true" />
                <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">{t("chat.selectConversation")}</p>
              </div>
            </div>
          )}
          {view === "catalog" && <ChannelCatalog />}
          {view === "live" && <LiveRooms myId={myId} />}
          {view === "favorites" && (
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
              <FavoritesPanel />
            </div>
          )}
          {view === "history" && (
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
              <CallHistory />
            </div>
          )}
          {view === "privacy" && (
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
              <ChatPrivacySettings viewerId={myId} />
            </div>
          )}
        </div>
      </section>
    </SocialAppShell>
  );
}
