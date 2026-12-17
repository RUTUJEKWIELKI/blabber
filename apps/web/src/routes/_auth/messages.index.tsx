import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";

import { RoomMark } from "@/components/common-room-masthead";
import { ContentTabs } from "@/components/content-tabs";
import { chat, type ChatMessage } from "@/components/chat/chat-api";
import { CallHistory, ChatPrivacySettings } from "@/components/chat/chat-settings";
import { ChannelCatalog } from "@/components/chat/channel-catalog";
import { ConversationList } from "@/components/chat/conversation-list";
import { StickerPackShareBanner } from "@/components/chat/etap1-panels";
import { LiveRooms } from "@/components/chat/live-rooms";
import { EmptyState } from "@/components/empty-state";
import { MessagesSkeleton } from "@/components/skeletons";
import SocialAppShell from "@/components/social-app-shell";
import { formatDateTime } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

// Index route, sibling of messages.$conversationId — NOT its parent.
// As messages.tsx this page was the parent layout of the thread route
// and, having no <Outlet />, swallowed it: the URL changed to
// /messages/<id> while the list (and "select a conversation") stayed.
export const Route = createFileRoute("/_auth/messages/")({
  component: MessagesPage,
  validateSearch: z.object({ invite: optionalStringParam(200), stickerPack: optionalStringParam(200) }),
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
  const { t } = useI18n();
  const { session } = Route.useRouteContext();
  const { invite, stickerPack } = Route.useSearch();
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
      <section className="room-inbox">
        <div className="room-inbox-heading">
          <h1 className="room-display">{t("chat.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("chat.subtitle")}</p>
        </div>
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
          className="room-inbox-tabs mt-5"
        />

        <div className="mt-4" id="messages-panel" role="tabpanel" aria-labelledby={`messages-panel-${view}`}>
          {view === "conversations" && (
            <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
              <ConversationList myId={myId} initialInvite={invite} />
              <div className="room-inbox-empty hidden h-[calc(var(--frame-height,100dvh)-10rem)] min-h-[28rem] items-center justify-center rounded-2xl border border-border bg-card p-6 text-center shadow-(--shadow-card) lg:flex">
                <div className="room-inbox-empty-content">
                  <RoomMark className="mx-auto mb-2 size-20 text-primary-text" />
                  <p className="max-w-sm text-sm leading-6 text-muted-foreground">{t("chat.selectConversation")}</p>
                </div>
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
              <ChatPrivacySettings />
            </div>
          )}
        </div>
      </section>
    </SocialAppShell>
  );
}
