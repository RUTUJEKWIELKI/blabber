import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { secureDocumentLoaded, secureDocumentPath } from "@/lib/e2ee/document-boundary";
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
    queryFn:({signal})=>readProductionAdmission(ownerId!,conversationId,signal),
    enabled:allowed,staleTime:0,gcTime:0,retry:false,refetchOnWindowFocus:true,refetchInterval:15_000,
  });
  const status=query.data;
  // Active describes a durable plaintext fence, not verified local keys.
  // Withdrawal stops new enrollment, not live-ACL access to converted rooms
  // or their device management. Ready still requires affirmative approval.
  const admitted=allowed&&query.isSuccess&&status?.eligible&&
    (conversationId===undefined
      ? status.mode==="active"||status.mode==="ready"||(status.accountApproved&&status.acceptingNew)
      : status.mode==="active"||(status.mode==="ready"&&status.accountApproved));
  if(admitted)return <NativeBrowserPreparation key={ownerId+"|"+(conversationId??"devices")}>{children}</NativeBrowserPreparation>;
  return <section className="space-y-3 p-4 text-sm text-muted-foreground">
    <a href="/messages" className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-primary-text">{t("chat.backToList")}</a>
    {allowed&&query.isPending?<p role="status">{t("common.loading")}</p>:<p role="alert">{nativeRequiredCopy(language).unavailable}</p>}
  </section>;
}
