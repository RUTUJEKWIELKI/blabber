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
      <section className="py-4 sm:py-6">
        <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="hidden max-h-[calc(100dvh-8rem)] min-w-0 overflow-y-auto overscroll-contain lg:block">
            <ConversationList activeId={conversationId} myId={myId} />
          </div>
          <div className="flex h-[calc(100dvh-11rem)] min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] sm:min-h-[28rem] md:h-[calc(100dvh-9rem)]">
            <MessageThread key={conversationId} conversationId={conversationId} myId={myId} showBack />
          </div>
        </div>
      </section>
    </SocialAppShell>
  );
}
