import { createFileRoute, useLocation } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, KeyRound } from "lucide-react";
import { WorkspaceHeading } from "@/components/workspace-heading";
import { NativeDeviceGate } from "@/components/chat/native-device-gate";
import { NativeKeyLossHelp } from "@/components/chat/native-key-loss-help";
import { NativeProductionDocument } from "@/components/chat/native-production-document";
import { NativeProductionAdmissionPanel } from "@/components/chat/native-production-admission-panel";
import { PrivateMessagingSetup } from "@/components/chat/private-messaging-setup";
import { NativeSettingsSectionTitle } from "@/components/chat/native-workspace-frame";
import { nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { secureDocumentLoaded } from "@/lib/e2ee/document-boundary";
import { nativeDeviceWorkspaceCopy } from "@/lib/i18n/native-device-workspace";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { useI18n, translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

// A non-nested Settings section. Never mount the profile form, global search,
// app rails, or ordinary messaging providers around the private credential.
export const Route = createFileRoute("/_auth/settings_/encryption")({
  component: EncryptionSettingsPage,
  caseSensitive: true,
  head: () => ({meta:[{title: nativeDeviceWorkspaceCopy(getLanguage()).title + " · " + translate(getLanguage(), "nav.settings") }]}),
});

function EncryptionSettingsPage() {
  const { session } = Route.useRouteContext();
  const validLocation = useLocation({select: l => l.pathname === "/settings/encryption" && !l.searchStr});
  return <EncryptionSettings ownerId={session.data?.user.id} validLocation={validLocation}/>;
}

export function EncryptionSettings({ownerId,validLocation}: {ownerId?:string; validLocation:boolean}) {
  const {language,t} = useI18n();
  const key = nativeDeviceWorkspaceCopy(language);
  const allowed = !!ownerId && validLocation && typeof location !== "undefined" &&
    location.pathname === "/settings/encryption" && !location.search && secureDocumentLoaded() && nativeProductionDmEnabled();
  return <main data-encryption-settings className="mx-auto min-h-dvh w-full max-w-5xl space-y-5 px-4 py-4 text-foreground sm:px-7 sm:py-7 [overflow-wrap:anywhere]">
    <nav aria-label={t("nav.settings")} className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
      <a href="/settings" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-semibold hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"><ArrowLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true"/>{t("nav.settings")}</a>
      <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true"/>
      <a href="/settings?section=account" className="inline-flex min-h-11 items-center rounded-lg px-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">{t("settings.accountTitle")}</a>
      <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true"/>
      <span aria-current="page" className="px-2 font-semibold text-foreground">{nativeDmAccountCopy(language).title}</span>
    </nav>
    <WorkspaceHeading icon={KeyRound} title={key.title} subtitle={key.reason}/>
    {allowed && ownerId ? <NativeSettingsSectionTitle.Provider value={key.title}>
      <NativeProductionDocument ownerId={ownerId} accountSetup={<PrivateMessagingSetup ownerId={ownerId} placement="settings" optional={<NativeProductionAdmissionPanel ownerId={ownerId}/>}/>}>
        <NativeDeviceGate ownerId={ownerId}/>
      </NativeProductionDocument>
    </NativeSettingsSectionTitle.Provider> : <p role="alert" className="rounded-xl border border-border p-4 text-sm">{nativeRequiredCopy(language).unavailable}</p>}
    <NativeKeyLossHelp/>
  </main>;
}
