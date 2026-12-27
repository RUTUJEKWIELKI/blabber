import { z } from "zod";
import { createFileRoute, redirect, useLocation } from "@tanstack/react-router";
import { getLanguage } from "@/lib/preferences";
import { pilotHomeserver } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { useI18n } from "@/lib/i18n";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeDevicePath, nativeGroupEnabled, nativeProductionBuild, nativeProductionDmBuild } from "@/lib/e2ee/native-dm-config";
import { readNativeThreadSelector, nativeThreadPath } from "@/lib/e2ee/continuation-path";
import { nativeSecureDocumentCopy } from "@/lib/i18n/native-secure-document";
import { ENCRYPTION_SETTINGS_PATH, isLegacyDeviceSelector } from "@/lib/e2ee/secure-paths";
import { secureDocumentLoaded } from "@/lib/e2ee/document-boundary";
import { MessageThread } from "@/components/chat/message-thread";
import { ArrowLeft, KeyRound, LockKeyhole } from "lucide-react";
import { NativeGroupGate } from "@/components/chat/native-group-gate";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { NativeDeviceGate } from "@/components/chat/native-device-gate";
import { NativeDmGate } from "@/components/chat/native-dm-gate";
import { SecureInboxGate } from "@/components/chat/secure-inbox-gate";
import { NativeOfflineNotice } from "@/components/chat/native-connection-status";
import { NativeProductionDocument } from "@/components/chat/native-production-document";

// The SDK and credential controls belong to a separate document, never a legacy conversation.
export const Route = createFileRoute("/_auth/secure-messages")({
  component: SecureMessagesPage,
  caseSensitive: true,
  beforeLoad: ({ location }) => {
    // Migrate only the unambiguous old production bookmark. Never forward a
    // raw query/fragment into account settings or reinterpret a thread/group.
    if (nativeProductionDmBuild && location.pathname === "/secure-messages" && isLegacyDeviceSelector(location.searchStr))
      throw redirect({ href: ENCRYPTION_SETTINGS_PATH, reloadDocument: true, replace: true });
  },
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
    thread: z.unknown().optional().transform(value => value === undefined ? undefined : value === true || value === "true" ? true : null),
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
  head: () => ({ meta: [{ title: nativeProductionDmBuild ? nativeDmAccountCopy(getLanguage()).title : secureInboxCopy(getLanguage()).title }] }),
});

function SecureMessagesPage() {
  const { session } = Route.useRouteContext();
  const { conversation, native, devices, group, thread } = Route.useSearch();
  const rawSearch = useLocation({select:location=>location.searchStr});
  const canonicalThread = readNativeThreadSelector(rawSearch);
  if (nativeProductionDmBuild) {
    // Only the canonical private thread (DM or separately admitted group) and its
    // account device management after authoritative admission. No group/DM
    // pilot selector, Matrix inbox, ordinary thread alias or plaintext fallback.
    const ownerId=session.data?.user.id;
    if (canonicalThread) return <NativeProductionDocument ownerId={ownerId} conversationId={canonicalThread}><NativeThreadDocument ownerId={ownerId} conversationId={canonicalThread}/></NativeProductionDocument>;
    return <NativeDmGate ownerId={ownerId} conversationId={null}/>;
  }
  if (canonicalThread !== undefined || thread !== undefined) {
    // The production candidate is a separate approved encrypted test group,
    // never a route into the ordinary thread or its server-readable archive.
    if (nativeProductionBuild) return <NativeDmGate ownerId={session.data?.user.id} conversationId={null}/>;
    return <NativeThreadDocument ownerId={session.data?.user.id} conversationId={canonicalThread ?? null}/>;
  }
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

/** The native canonical view reuses the ordinary thread's ACL, account guards,
 * memberships and read-only archive without loading the general workspace. */
function NativeThreadDocument({ownerId, conversationId}: {ownerId?:string;conversationId:string|null}) {
  const {language,t}=useI18n();
  const allowed=Boolean(ownerId&&conversationId&&secureDocumentLoaded()&&nativeGroupEnabled());
  return <main className="mx-auto flex h-dvh w-full max-w-4xl flex-col gap-2 p-2 text-foreground sm:gap-3 sm:p-4">
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-border px-1 pb-1">
      <a href="/messages" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"><ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true"/>{t("chat.backToList")}</a>
      {nativeProductionDmBuild && <a className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-primary-text hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" href={nativeDevicePath}><KeyRound className="size-4 shrink-0" aria-hidden="true"/>{nativeDmAccountCopy(language).manage}</a>}
    </header>
    <NativeOfflineNotice/>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      {allowed && conversationId ? <MessageThread key={conversationId} myId={ownerId} conversationId={conversationId} isolatedNative/>
        : <section className="space-y-2 p-4 text-sm text-muted-foreground"><LockKeyhole aria-hidden="true" className="size-5"/><p role="alert">{nativeRequiredCopy(language).unavailable}</p>{ownerId && conversationId && nativeGroupEnabled() && !secureDocumentLoaded() && <a className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-primary-text" href={nativeThreadPath(conversationId)}>{nativeSecureDocumentCopy(language).open}</a>}</section>}
    </div>
  </main>;
}
