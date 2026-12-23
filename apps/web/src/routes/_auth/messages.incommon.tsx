import { createFileRoute } from "@tanstack/react-router";

import { ConversationList } from "@/components/chat/conversation-list";
import { OfficialInbox } from "@/components/chat/official-inbox";
import SocialAppShell from "@/components/social-app-shell";
import { officialInboxCopy } from "@/lib/i18n/official-inbox";
import { getLanguage } from "@/lib/preferences";
import "@/components/chat/inbox-layout.css";

// A static, authenticated destination. Never pass a pseudo-conversation ID
// to the chat router, mini-chat, presence, read receipts or message composer.
export const Route = createFileRoute("/_auth/messages/incommon")({
  component: OfficialConversationPage,
  head: () => ({ meta: [{ title: officialInboxCopy[getLanguage()][0] }] }),
});

function OfficialConversationPage() {
  const { session } = Route.useRouteContext();
  return <SocialAppShell activePage="messages">
    <section className="room-thread-layout grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] gap-3 py-2 sm:py-3 lg:grid-cols-[clamp(16rem,30%,20rem)_minmax(0,1fr)]">
      <div className="hidden min-h-0 min-w-0 overflow-y-auto overscroll-contain lg:block">
        <ConversationList officialSelected myId={session.data?.user.id} />
      </div>
      <div className="room-inbox-thread flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card">
        <OfficialInbox />
      </div>
    </section>
  </SocialAppShell>;
}
