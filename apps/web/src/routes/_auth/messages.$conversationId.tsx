import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { ConversationList } from "@/components/chat/conversation-list";
import { MessageThread } from "@/components/chat/message-thread";
import SocialAppShell from "@/components/social-app-shell";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

import "@/components/chat/inbox-layout.css";

export const Route = createFileRoute("/_auth/messages/$conversationId")({
  component: ConversationPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.messages") }] }),
});

function ConversationPage() {
  const { conversationId } = Route.useParams();
  const { session } = Route.useRouteContext();
  const myId = session.data?.user.id;
  const layout = useRef<HTMLElement>(null);

  useEffect(() => {
    const shell = layout.current?.closest<HTMLElement>(".social-shell");
    const frame = shell?.closest<HTMLElement>(".app-route-frame");
    const viewport = window.visualViewport;
    if (!shell || !frame || !viewport) return;
    const narrow = window.matchMedia("(width < 48rem)");
    function updateAvailableHeight() {
      if (!shell || !frame || !viewport) return;
      // Some mobile browsers overlay the keyboard without resizing dvh.
      // Do not mistake zoom for the keyboard or override the desktop frame.
      const keyboard = narrow.matches && viewport.scale === 1 &&
        window.innerHeight - viewport.height > 100;
      shell.toggleAttribute("data-thread-keyboard", keyboard);
      if (keyboard) frame.style.setProperty("--room-thread-viewport", `${viewport.height}px`);
      else frame.style.removeProperty("--room-thread-viewport");
    }
    updateAvailableHeight();
    viewport.addEventListener("resize", updateAvailableHeight);
    window.addEventListener("resize", updateAvailableHeight);
    return () => {
      viewport.removeEventListener("resize", updateAvailableHeight);
      window.removeEventListener("resize", updateAvailableHeight);
      shell.removeAttribute("data-thread-keyboard");
      frame.style.removeProperty("--room-thread-viewport");
    };
  }, []);

  return (
    <SocialAppShell activePage="messages">
      <section ref={layout} className="room-thread-layout grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] gap-3 py-2 sm:py-3 lg:grid-cols-[clamp(16rem,30%,20rem)_minmax(0,1fr)]">
        <div className="hidden min-h-0 min-w-0 overflow-y-auto overscroll-contain lg:block">
          <ConversationList activeId={conversationId} myId={myId} />
        </div>
        <div className="room-inbox-thread flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
          <MessageThread key={conversationId} conversationId={conversationId} myId={myId} showBack />
        </div>
      </section>
    </SocialAppShell>
  );
}
