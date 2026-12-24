import { createFileRoute } from "@tanstack/react-router";
import { getLanguage } from "@/lib/preferences";
import { pilotHomeserver } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { SecureInboxGate } from "@/components/chat/secure-inbox-gate";

// The SDK and credential controls belong to a separate document, never a legacy conversation.
export const Route = createFileRoute("/_auth/secure-messages")({
  component: SecureMessagesPage,
  head: () => ({ meta: [{ title: secureInboxCopy(getLanguage()).title }] }),
});

function SecureMessagesPage() {
  const { session } = Route.useRouteContext();
  return <SecureInboxGate ownerId={session.data?.user.id} homeserver={pilotHomeserver()}/>;
}
