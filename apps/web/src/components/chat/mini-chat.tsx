import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronUp, Expand, MessagesSquare, Minus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { swipeDirection, type SwipePoint } from "@/lib/design-v3";
import { cachedViewer } from "@/lib/viewer-cache";
import { useI18n } from "@/lib/i18n";

import { MINI_CHAT_EVENT } from "./chat-api";
import { MessageThread } from "./message-thread";

/**
 * Floating mini chat window (desktop). Opened from the conversation
 * list via the MINI_CHAT_EVENT window event; mounted once per authenticated workspace owner.
 */
export function MiniChatHost({ myId }: { myId?: string }) {
  const queryClient = useQueryClient();
  const { t } = useI18n();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const touchStart = useRef<SwipePoint | null>(null);

  useEffect(() => {
    function onOpen(event: Event) {
      const detail = (event as CustomEvent).detail as { conversationId?: unknown; ownerId?: unknown } | undefined;
      if (!myId || cachedViewer(queryClient) !== myId || detail?.ownerId !== myId ||
          typeof detail.conversationId !== "string" || !detail.conversationId) return;
      setConversationId(detail.conversationId);
      setCollapsed(false);
    }
    window.addEventListener(MINI_CHAT_EVENT, onOpen);
    return () => window.removeEventListener(MINI_CHAT_EVENT, onOpen);
  }, [myId, queryClient]);

  if (!conversationId) return null;

  // Actions reveal on hover/focus (A19); always visible on touch.
  const iconButton =
    "flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 motion-reduce:transition-none";

  return (
    <div data-mini-chat className="group fixed right-4 bottom-4 z-(--layer-floating) hidden max-h-[calc(100dvh-2rem)] w-96 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-dialog) md:flex">
      <div
        className="flex min-w-0 items-center gap-0.5 border-b border-border bg-muted/40 px-2"
        onTouchStart={(event) => {
          const touch = event.touches[0];
          touchStart.current = touch
            ? { x: touch.clientX, y: touch.clientY, at: Date.now() }
            : null;
        }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          const touch = event.changedTouches[0];
          touchStart.current = null;
          if (!start || !touch) return;
          const direction = swipeDirection(start, {
            x: touch.clientX,
            y: touch.clientY,
            at: Date.now(),
          });
          if (direction === "down" || direction === "right") setConversationId(null);
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5 px-1 text-sm font-semibold"><MessagesSquare className="size-4 shrink-0 text-primary-text" aria-hidden="true" /><span className="truncate">{t("chat.title")}</span></div>
        <Link
          to="/messages/$conversationId"
          params={{ conversationId }}
          aria-label={t("chat.openFull")}
          title={t("chat.openFull")}
          className={iconButton}
          onClick={() => setConversationId(null)}
        >
          <Expand className="size-4" aria-hidden="true" />
        </Link>
        <button
          type="button"
          aria-label={t("chat.miniChat")}
          title={t("chat.miniChat")}
          aria-expanded={!collapsed}
          className={iconButton}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? <ChevronUp className="size-4" aria-hidden="true" /> : <Minus className="size-4" aria-hidden="true" />}
        </button>
        <button
          type="button"
          aria-label={t("common.close")}
          title={t("common.close")}
          className={iconButton}
          onClick={() => setConversationId(null)}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      {!collapsed && (
        <div className="flex h-[32rem] max-h-[70dvh] min-h-0 flex-col">
          <MessageThread key={conversationId} conversationId={conversationId} myId={myId} compact />
        </div>
      )}
    </div>
  );
}
