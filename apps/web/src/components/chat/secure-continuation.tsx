import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Shield, ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { conversationCutoverBuild, managedSecurePilot, pilotHomeserver, SECURE_INBOX_PATH } from "@/lib/e2ee/pilot-config";
import { secureConversationAction, secureConversationStatus, type SecureConversationStatus } from "@/lib/e2ee/conversation-status";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { useI18n } from "@/lib/i18n";
import type { ConversationDetail } from "./chat-api";

export const continuationPath = (conversationId: string) => SECURE_INBOX_PATH + "?" + new URLSearchParams({conversation:conversationId});
export const continuationKey = (ownerId:string,conversationId:string) => ["secure-continuation",ownerId,conversationId] as const;

export function useSecureContinuation(ownerId:string, conversationId:string, conversation?:ConversationDetail) {
  const available = conversationCutoverBuild && managedSecurePilot && !!pilotHomeserver();
  const supported = conversation?.myStatus==="active" && (conversation.type==="dm" || conversation.type==="group");
  const eligible = supported && conversation!.participants.length>=2 && conversation!.participants.length<=8;
  const shouldCheck = !!(conversation?.plaintextWritesClosed || (available && eligible));
  const result = useQuery({queryKey:continuationKey(ownerId,conversationId),
    queryFn:({signal})=>secureConversationStatus(conversationId,ownerId,signal),
    enabled:shouldCheck, retry:false, staleTime:0, gcTime:0,
    refetchInterval:shouldCheck?5_000:false});
  // Once observed closed, do not resurrect the ordinary composer on stale
  // responses, lost connectivity or rollback of the frontend feature switch.
  const [closed,setClosed] = useState(false);
  const closedNow = closed || !!conversation?.plaintextWritesClosed || !!result.data?.plaintextClosed || result.data?.state==="active";
  useEffect(()=>{if(closedNow)setClosed(true);},[closedNow]);
  const legacyConfirmed = result.isSuccess && !!result.data &&
    (result.data.state==="unrequested" || result.data.state==="pending") && result.data.plaintextClosed===false;
  const readOnly = closedNow || !!(conversationCutoverBuild && eligible && (!available || !legacyConfirmed));
  return {result,closed:closedNow,readOnly,available,eligible};
}

type Props = {
  ownerId:string; conversationId:string;
  continuation:ReturnType<typeof useSecureContinuation>;
  onChanged:()=>void;
};
const button = "inline-flex min-h-11 max-w-full items-center justify-center rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-card-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";
export function SecureContinuation({ownerId,conversationId,continuation,onChanged}:Props) {
  return <ContinuationPanel key={JSON.stringify([ownerId,conversationId])} ownerId={ownerId} conversationId={conversationId} continuation={continuation} onChanged={onChanged}/>;
}
function ContinuationPanel({ownerId,conversationId,continuation,onChanged}:Props) {
  const {language,formatNumber,t} = useI18n();
  const copy=secureContinuationCopy(language);
  const qc=useQueryClient();
  const {result,closed,readOnly,available,eligible}=continuation;
  const data=result.data;
  const abort=useRef<AbortController|null>(null);
  const lock=useRef(false);
  useEffect(()=>()=>{abort.current?.abort();},[]);
  const action=useMutation({retry:false,networkMode:"always",mutationFn:async (values:{kind:"request"|"consent";epoch?:number;agree?:boolean})=>{
    if(lock.current)throw new Error("busy");
    lock.current=true;
    const controller=new AbortController();abort.current=controller;
    try {
      const updated=await secureConversationAction(values.kind,{conversationId,expectedOwnerId:ownerId,...(values.kind==="consent"?{epoch:values.epoch,agree:values.agree}:{})},controller.signal);
      if(controller.signal.aborted)throw new Error("cancelled");
      // A stale status query must not overwrite consent/closure just returned.
      await qc.cancelQueries({queryKey:continuationKey(ownerId,conversationId),exact:true});
      if(!controller.signal.aborted){qc.setQueryData(continuationKey(ownerId,conversationId),updated);onChanged();}
    } finally {lock.current=false;if(abort.current===controller)abort.current=null;}
  }});
  if(!closed && (!conversationCutoverBuild || !eligible))return null;
  const path=continuationPath(conversationId);
  const state=result.isError?undefined:data?.state;
  const pending=state==="pending" && data?.epoch!=null;
  const active=state==="active" && data?.plaintextClosed===true;
  const request=state==="unrequested" || state==="invalidated";
  const count=(d:SecureConversationStatus) => formatNumber(d.consentCount)+"/"+formatNumber(d.memberCount);
  return <details className="shrink-0 border-b border-border bg-card px-3 py-1" open={readOnly || undefined}>
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
      {readOnly?<ShieldAlert className="size-4 shrink-0" aria-hidden="true"/>:<Shield className="size-4 shrink-0" aria-hidden="true"/>}
      <span className="min-w-0 flex-1 wrap-anywhere">{copy.title}</span>
      {!readOnly && <span className="min-w-0 max-w-[46%] wrap-anywhere text-end text-xs text-muted-foreground">{copy.ordinary}</span>}
      {data && data.memberCount>0 && <span className="text-xs tabular-nums text-muted-foreground">{count(data)}</span>}
    </summary>
    <div className="max-h-[45dvh] space-y-2 overflow-y-auto overscroll-contain pb-3 text-sm text-muted-foreground">
      {readOnly && <p role="status" className="font-semibold text-card-foreground">{copy.archive}</p>}
      <p>{copy.scope}</p>
      {data?.epoch!=null && <p>{copy.generation} {formatNumber(data.epoch)} · {copy.consent}: {count(data)}</p>}
      {state==="paused" && <p role="status">{copy.paused}</p>}
      {state==="invalidated" && <p role="status">{copy.invalidated}</p>}
      {state==="unsupported" ? <p role="status">{copy.unsupported}</p> : !available || result.isError ? <p role="alert">{copy.unavailable}</p> : result.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {(pending || request || active || state==="unsupported" || state==="paused") && available && <div className="flex flex-wrap gap-2">
        {request && <button type="button" className={button} disabled={action.isPending} onClick={()=>action.mutate({kind:"request"})}>{copy.request}</button>}
        {pending && <button type="button" className={button} disabled={action.isPending} onClick={()=>action.mutate({kind:"consent",epoch:data.epoch!,agree:!data.consented})}>{data.consented?copy.withdraw:copy.agree}</button>}
        <a className={button} href={path}>{active?copy.open:copy.setup}</a>
      </div>}
      {pending && <p role="status">{copy.waiting}</p>}
      {(action.isError || result.isError) && <div className="flex flex-wrap gap-2">
        {action.isError && <p role="alert">{copy.unavailable}</p>}
        <button type="button" className={button} disabled={result.isFetching||action.isPending} onClick={()=>{action.reset();void result.refetch();}}>{t("common.tryAgain")}</button>
      </div>}
    </div>
  </details>;
}
