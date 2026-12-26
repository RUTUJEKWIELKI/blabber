import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { secureDocumentLoaded, secureDocumentPath } from "@/lib/e2ee/document-boundary";
import { productionGroupEnabled, readGroupAdmission, checkGroupDeviceAdmission } from "@/lib/e2ee/native-production-group-admission";
import { readProductionAdmission } from "@/lib/e2ee/native-production-admission";
import { NativeBrowserPreparation } from "./native-browser-preparation";

/** Read-only server admission precedes any destructive browser preparation or
 * crypto import. Device enrollment and per-room setup share the same fresh
 * document boundary, and lack of an affirmative response never falls back to
 * a plaintext composer. Backend still checks every key/message operation. */
export function NativeProductionDocument({ownerId,conversationId,children}:{ownerId?:string;conversationId?:string;children:ReactNode}) {
  const {language,t}=useI18n();
  const allowed=!!ownerId&&nativeProductionDmEnabled()&&secureDocumentLoaded()&&secureDocumentPath(location.pathname);
  const query=useQuery({
    queryKey:["native-production-document-admission",ownerId,conversationId],
    queryFn:async({signal})=>{
      const dm=await readProductionAdmission(ownerId!,conversationId,signal);
      const dmAllowed=dm.eligible && (conversationId===undefined
        ? dm.mode==="active"||dm.mode==="ready"||(dm.accountApproved&&dm.acceptingNew)
        : dm.mode==="active"||(dm.mode==="ready"&&dm.accountApproved));
      if(dmAllowed)return {admitted:true,version:"dm"};
      if(!productionGroupEnabled())return {admitted:false,version:"off"};
      // A private group is not a DM entitlement. Its own server decision
      // is bound to the current roster and cannot synthesize any votes.
      if(conversationId!==undefined){
        if(dm.eligible)return {admitted:false,version:"off"};
        const g=await readGroupAdmission(ownerId!,conversationId,signal);
        return {admitted:g.eligible&&g.ownApproved&&g.peerApproved&&(g.mode==="ready"||g.mode==="active"),
          version:JSON.stringify(["group",g.rosterVersion,g.memberIds])};
      }
      return {admitted:await checkGroupDeviceAdmission(ownerId!,signal),version:"group-device"};
    },
    enabled:allowed,staleTime:0,gcTime:0,retry:false,refetchOnWindowFocus:true,refetchInterval:15_000,
  });
  if(allowed&&query.isSuccess&&query.data.admitted)return <NativeBrowserPreparation key={JSON.stringify([ownerId,conversationId,query.data.version])}>{children}</NativeBrowserPreparation>;
  return <section className="space-y-3 p-4 text-sm text-muted-foreground">
    <a href="/messages" className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-primary-text">{t("chat.backToList")}</a>
    {allowed&&query.isPending?<p role="status">{t("common.loading")}</p>:<p role="alert">{nativeRequiredCopy(language).unavailable}</p>}
  </section>;
}
