import { Link } from "@tanstack/react-router";
import { Expand, Minus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { swipeDirection, type SwipePoint } from "@/lib/design-v3";
import { useI18n } from "@/lib/i18n";

import { MINI_CHAT_EVENT, MINI_CHAT_STATE_EVENT } from "./chat-api";
import { MessageThread } from "./message-thread";

/**
 * Floating mini chat window (desktop). Opened from the conversation
 * list via the MINI_CHAT_EVENT window event; mounted by the shell.
 */
export function MiniChatHost({ myId }: { myId?: string }) {
  const { t } = useI18n();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const touchStart = useRef<SwipePoint | null>(null);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent(MINI_CHAT_STATE_EVENT, { detail: { open: Boolean(conversationId) } }),
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent(MINI_CHAT_STATE_EVENT, { detail: { open: false } }),
      );
    };
  }, [conversationId]);

  useEffect(() => {
    function onOpen(event: Event) {
      const detail = (event as CustomEvent).detail as { conversationId: string };
      setConversationId(detail.conversationId);
      setCollapsed(false);
    }
    window.addEventListener(MINI_CHAT_EVENT, onOpen);
    return () => window.removeEventListener(MINI_CHAT_EVENT, onOpen);
  }, []);

  if (!conversationId) return null;

  // Actions reveal on hover/focus (A19); always visible on touch.
  const iconButton =
    "flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100";

  return (
    <div className="group fixed right-4 bottom-4 z-(--layer-floating) hidden max-h-[calc(100dvh-2rem)] w-96 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-dialog) md:flex">
      <div
        className="flex items-center justify-end gap-0.5 border-b border-border px-1"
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
          <Minus className="size-4" aria-hidden="true" />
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
