import { useAdmissionWait } from "./use-admission-wait";
import { nativeAdmissionWait } from "@/lib/i18n/native-admission-wait";
import { CircleAlert, LoaderCircle, LockKeyhole, Settings } from "lucide-react";
import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeDeviceWorkspaceCopy } from "@/lib/i18n/native-device-workspace";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { NativeWorkspaceFrame, workspaceAction, workspaceCard } from "./native-workspace-frame";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeDevicePath, nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { secureDocumentLoaded, secureDocumentPath } from "@/lib/e2ee/document-boundary";
import { productionGroupEnabled, readGroupAdmission, checkGroupDeviceAdmission } from "@/lib/e2ee/native-production-group-admission";
import { readProductionAdmission } from "@/lib/e2ee/native-production-admission";
import { nativeConnectionCopy } from "@/lib/i18n/native-connection";
import { useNativeOnline, useSlowNativeRead } from "./native-connection-status";
import { NativeBrowserPreparation } from "./native-browser-preparation";

/** Read-only server admission precedes any destructive browser preparation or
 * crypto import. Device enrollment and per-room setup share the same fresh
 * document boundary, and lack of an affirmative response never falls back to
 * a plaintext composer. Backend still checks every key/message operation. */
type Props = {ownerId?: string; conversationId?: string; accountSetup?: ReactNode; children: ReactNode};
export function NativeProductionDocument(props: Props) {
  return <ScopedDocument key={JSON.stringify([props.ownerId, props.conversationId])} {...props}/>;
}
function ScopedDocument({ ownerId, conversationId, children, accountSetup }: Props) {
  const {language,t}=useI18n();
  const online = useNativeOnline();
  const allowed=!!ownerId&&nativeProductionDmEnabled()&&secureDocumentLoaded()&&secureDocumentPath(location.pathname);
  const query=useQuery({
    queryKey:["native-production-document-admission",ownerId,conversationId],
    queryFn:async({signal})=>{
      const dm=await readProductionAdmission(ownerId!,conversationId,signal);
      const dmAllowed=dm.eligible && (conversationId===undefined
        ? dm.mode==="active"||dm.mode==="ready"||(dm.accountApproved&&dm.acceptingNew)
        : dm.mode==="active"||(dm.mode==="ready"&&dm.accountApproved));
      if(dmAllowed)return {admitted:true,version:"dm"};
      const accountFirst = conversationId === undefined && dm.eligible && dm.mode === "opt-in"
        && !dm.accountApproved && dm.acceptingNew;
      if(!productionGroupEnabled())return {admitted:false,version:"off",accountFirst};
      // A private group is not a DM entitlement. Its own server decision
      // is bound to the current roster and cannot synthesize any votes.
      if(conversationId!==undefined){
        if(dm.eligible)return {admitted:false,version:"off"};
        const g=await readGroupAdmission(ownerId!,conversationId,signal);
        return {admitted:g.eligible&&g.ownApproved&&g.peerApproved&&(g.mode==="ready"||g.mode==="active"),
          version:JSON.stringify(["group",g.rosterVersion,g.memberIds])};
      }
      return {admitted:await checkGroupDeviceAdmission(ownerId!,signal),version:"group-device",accountFirst};
    },
    enabled:allowed && online,staleTime:0,gcTime:0,retry:false,refetchOnWindowFocus:true,refetchOnReconnect:true,
    // A redacted account denial has already exhausted the bounded contention
    // rereads. Offer a manual retry; do not loop on a missing entitlement.
    refetchInterval: state => accountSetup && state.state.data?.admitted === false && !state.state.data.accountFirst ? false : 15_000,
  });
  const retryAt = useAdmissionWait(query.error);
  const waiting = allowed && online && (query.isPending || (query.isSuccess && !query.isFetchedAfterMount));
  const slow = useSlowNativeRead(waiting && query.isFetching ? JSON.stringify([ownerId, conversationId]) : null);
  // Never start from a cached decision while offline. A connection hint alone
  // must not tear down the same already-admitted editor (and lose its draft).
  // Authoritative denial/error still unmounts it, including after reconnect.
  const approvedVersion = allowed && query.isSuccess && query.isFetchedAfterMount && query.data.admitted
    ? query.data.version : null;
  if(approvedVersion !== null)return <NativeBrowserPreparation key={JSON.stringify([ownerId,conversationId,approvedVersion])}>{children}</NativeBrowserPreparation>;
  const guide = nativeDeviceWorkspaceCopy(language);
  const accountFirst = allowed && query.isSuccess && query.isFetchedAfterMount && query.data.accountFirst === true;
  const deniedAccountSetup = !!accountSetup && conversationId === undefined && query.isSuccess && query.isFetchedAfterMount && !query.data.admitted && !accountFirst;
  return <NativeWorkspaceFrame backHref="/messages" backLabel={t("chat.backToList")} kicker={nativeDmAccountCopy(language).title}
    title={conversationId === undefined ? guide.title : t("nav.messages")} icon={LockKeyhole}>
    {accountFirst && accountSetup ? accountSetup : (!allowed || online) && <section className={workspaceCard}>
      {waiting ? <p role="status" className="flex items-center gap-2 text-sm"><LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true"/>{slow ? nativeConnectionCopy(language, "slow") : t("common.loading")}</p> :
        <p role="alert" className="flex items-start gap-3 text-sm leading-relaxed">
          <CircleAlert className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true"/>
          {retryAt ? nativeAdmissionWait(language,retryAt) : accountFirst ? guide.accountFirst : allowed && query.isError ? nativeConnectionCopy(language, "unavailable") : nativeRequiredCopy(language).unavailable}
        </p>}
      {accountFirst && <a className={workspaceAction} href={nativeDevicePath}><Settings className="size-4" aria-hidden="true"/>{t("nav.settings")}</a>}
      {allowed && (query.isError || deniedAccountSetup) && <Button type="button" className="min-h-11" variant="outline" disabled={query.isFetching || !!retryAt} onClick={() => void query.refetch()}>{t("common.tryAgain")}</Button>}
    </section>}
  </NativeWorkspaceFrame>;
}
