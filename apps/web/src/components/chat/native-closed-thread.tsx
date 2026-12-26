import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@blabber/ui/components/button";
import { Archive, ArrowLeft, FileDown, Shield } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { formatDateTime } from "@/lib/format";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { canShowNativeLegacyArchive, type ThreadTransport } from "@/lib/e2ee/native-thread-transport";
import { mergeMessages } from "@/lib/chat-ui";
import { isHttpUrl } from "@/lib/safe-url";
import { NativeProductionGroupControls } from "./native-production-group-controls";
import { productionGroupEnabled } from "@/lib/e2ee/native-production-group-admission";
import { chatClient, conversationName, type ChatMessage, type ConversationDetail } from "./chat-api";
import { NativeCutoverGate } from "./native-cutover-gate";

type Props={ownerId:string;conversationId:string;conversation:ConversationDetail;mode:ThreadTransport;showBack?:boolean;onChanged:()=>void};

// The read-only archive has a separate account-scoped cache and never mounts
// ordinary composer, optimistic rows, typing, delivered/read or write actions.
function LegacyArchive({ownerId,conversationId}:{ownerId:string;conversationId:string}){
  const {language,t}=useI18n();const copy=secureContinuationCopy(language);
  const query=useInfiniteQuery({
    queryKey:["native-legacy-archive",ownerId,conversationId],initialPageParam:undefined as string|undefined,
    queryFn:async({pageParam,signal}):Promise<{items:ChatMessage[];nextCursor?:string|null}>=>chatClient.messages.query({conversationId,...(pageParam?{cursor:pageParam}:{})},{signal}),
    getNextPageParam:page=>page.nextCursor??undefined,retry:false,staleTime:0,gcTime:0,refetchOnMount:"always",refetchOnWindowFocus:true,
  });
  const messages=mergeMessages((query.data?.pages??[]).map(page=>page.items.map(message=>({...message,senderId:message.sender.id}))));
  return <section aria-label={copy.archive} className="space-y-3 p-3 sm:p-4">
    {query.isPending?<p role="status">{t("common.loading")}</p>:query.isError?<p role="alert" className="text-sm text-destructive">{t("chat.loadError")}</p>:messages.length===0?<p className="text-sm text-muted-foreground">{t("chat.emptyThread")}</p>:null}
    {query.isSuccess&&<>
      {query.hasNextPage&&<Button type="button" variant="outline" className="min-h-11" disabled={query.isFetchingNextPage} onClick={()=>void query.fetchNextPage()}>{t("chat.loadEarlier")}</Button>}
      {messages.filter(message=>!message.deleted).map(message=><article key={message.id} className="min-w-0 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap items-baseline gap-2 text-sm"><bdi className="font-semibold">{message.sender.name}</bdi><time className="text-xs text-muted-foreground" dateTime={message.createdAt}>{formatDateTime(message.createdAt,language)}</time></div>
        {message.content&&<p className="whitespace-pre-wrap break-words text-sm">{message.content}</p>}
        {message.mediaUrl&&isHttpUrl(message.mediaUrl)&&<a href={message.mediaUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-h-11 max-w-full items-center gap-2 break-all text-sm text-primary-text underline"><FileDown className="size-4 shrink-0" aria-hidden="true"/>{message.mediaName??t("chat.previewFile")}</a>}
        {message.poll&&<p className="wrap-anywhere text-sm">{message.poll.question}</p>}
      </article>)}
    </>}
  </section>;
}


export function NativeLegacyArchiveDisclosure({ownerId,conversationId}:{ownerId:string;conversationId:string}) {
  const {language}=useI18n();const archive=secureContinuationCopy(language);
  const [archiveOpen,setArchiveOpen]=useState(false);
  return <details className="rounded-2xl border border-border bg-muted/30" open={archiveOpen} onToggle={event=>setArchiveOpen(event.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer rounded-2xl px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring"><Archive aria-hidden="true" className="mx-1.5 inline size-4 text-muted-foreground"/>{archive.archive}</summary>
    {archiveOpen&&<LegacyArchive key={JSON.stringify([ownerId,conversationId])} ownerId={ownerId} conversationId={conversationId}/>}
  </details>;
}

export function NativeClosedThread({ownerId,conversationId,conversation,mode,showBack,onChanged}:Props){
  const {language,t}=useI18n();const copy=nativeCutoverCopy(language);
  const mayReadArchive=canShowNativeLegacyArchive(mode,conversation);
  const knownClosed=conversation.plaintextWritesClosed===true||mode==="native";
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-native-closed-thread="true">
    <header className="flex shrink-0 items-center gap-3 border-b border-border bg-card px-3 py-3 sm:px-5">
      {showBack&&<Link to="/messages" className="grid min-h-11 min-w-11 place-items-center rounded-lg text-primary-text focus-visible:outline-2 focus-visible:outline-ring lg:hidden" aria-label={t("chat.backToList")}><ArrowLeft className="size-5" aria-hidden="true"/></Link>}
      <Shield className="size-9 shrink-0 rounded-xl bg-primary/10 p-2 text-primary-text" aria-hidden="true"/>
      <div className="min-w-0 flex-1"><h2 className="break-words text-base font-semibold leading-tight">{conversationName(conversation,ownerId)||t("contentUi.unnamedConversation")}</h2><p className="mt-0.5 text-sm text-muted-foreground">{mode==="native"?copy.list:knownClosed?copy.closed:t("chat.loadError")}</p></div>
    </header>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4">
      {mode==="native"&&conversation.type==="group"&&productionGroupEnabled()&&<NativeProductionGroupControls ownerId={ownerId} conversationId={conversationId} participants={conversation.participants}/>}
      {mode==="native"?<NativeCutoverGate ownerId={ownerId} conversationId={conversationId} productionGroup={conversation.type==="group"&&productionGroupEnabled()} participants={conversation.participants} closedNative onCutoverChanged={onChanged}/>:<p role="alert" className="rounded-lg border border-border p-3 text-sm text-muted-foreground">{knownClosed?copy.unavailable:t("chat.loadError")}</p>}
      {mayReadArchive?<NativeLegacyArchiveDisclosure ownerId={ownerId} conversationId={conversationId}/>:<p className="rounded-lg border border-border p-3 text-sm text-muted-foreground">{copy.archiveUnavailable}</p>}
    </div>
  </section>;
}
