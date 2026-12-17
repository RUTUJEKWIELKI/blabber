import { createFileRoute } from "@tanstack/react-router";

import { ConversationList } from "@/components/chat/conversation-list";
import { MessageThread } from "@/components/chat/message-thread";
import SocialAppShell from "@/components/social-app-shell";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/messages/$conversationId")({
  component: ConversationPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.messages") }] }),
});

function ConversationPage() {
  const { conversationId } = Route.useParams();
  const { session } = Route.useRouteContext();
  const myId = session.data?.user.id;

  return (
    <SocialAppShell activePage="messages">
      <section className="room-inbox">
        <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
          <div className="hidden max-h-[calc(var(--frame-height,100dvh)-8rem)] min-w-0 overflow-y-auto overscroll-contain lg:block">
            <ConversationList activeId={conversationId} myId={myId} />
          </div>
          <div className="room-inbox-thread flex h-[calc(100dvh-11rem)] min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card) sm:min-h-[28rem] md:h-[calc(var(--frame-height,100dvh)-10rem)]">
            <MessageThread key={conversationId} conversationId={conversationId} myId={myId} showBack />
          </div>
        </div>
      </section>
    </SocialAppShell>
  );
}
