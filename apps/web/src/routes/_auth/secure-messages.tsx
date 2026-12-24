import { z } from "zod";
import { createFileRoute } from "@tanstack/react-router";
import { getLanguage } from "@/lib/preferences";
import { pilotHomeserver } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { NativeGroupGate } from "@/components/chat/native-group-gate";
import { NativeDeviceGate } from "@/components/chat/native-device-gate";
import { NativeDmGate } from "@/components/chat/native-dm-gate";
import { SecureInboxGate } from "@/components/chat/secure-inbox-gate";

// The SDK and credential controls belong to a separate document, never a legacy conversation.
export const Route = createFileRoute("/_auth/secure-messages")({
  component: SecureMessagesPage,
  validateSearch: z.object({
    native: z
      .unknown()
      .optional()
      .transform((value) =>
        value === undefined
          ? undefined
          : value === true || value === "true"
            ? true
            : null,
      ),
    devices: z.unknown().optional().transform(value => value === undefined ? undefined : value === true || value === "true" ? true : null),
    group: z.unknown().optional().transform(value => value === undefined ? undefined : value === true || value === "true" ? true : null),
    conversation: z
      .unknown()
      .optional()
      .transform((value) =>
        value === undefined
          ? undefined
          : typeof value === "string" && /^[A-Za-z0-9_-]{1,255}$/.test(value)
            ? value
            : null,
      ),
  }),
  head: () => ({ meta: [{ title: secureInboxCopy(getLanguage()).title }] }),
});

function SecureMessagesPage() {
  const { session } = Route.useRouteContext();
  const { conversation, native, devices, group } = Route.useSearch();
  if (devices !== undefined || group !== undefined) {
    if (native === true && devices === true && group === undefined && conversation === undefined)
      return <NativeDeviceGate ownerId={session.data?.user.id}/>;
    if (native === true && group === true && devices === undefined && conversation)
      return <NativeGroupGate ownerId={session.data?.user.id} conversationId={conversation}/>;
    return <NativeDmGate ownerId={session.data?.user.id} conversationId={null}/>;
  }
  if (native !== undefined)
    return (
      <NativeDmGate
        ownerId={session.data?.user.id}
        conversationId={native ? conversation : null}
      />
    );
  return (
    <SecureInboxGate
      ownerId={session.data?.user.id}
      homeserver={pilotHomeserver()}
      mappedConversationId={conversation}
    />
  );
}
