import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { formatDateTime } from "@/lib/format";
import { chatClient } from "./chat-api";

type HeldSchedule = {
  id: string;
  senderId: string;
  content: string | null;
  createdAt: string;
  scheduledAt: string;
  mediaType?: string | null;
  mediaName?: string | null;
};
type HeldPage = { items: HeldSchedule[]; nextCursor: string | null };

function HeldScheduleList({ownerId,conversationId}: {ownerId:string;conversationId:string}) {
  const {t,language}=useI18n(), copy=nativeRequiredLegacyCopy(language);
  const query=useInfiniteQuery({
    queryKey:["native-held-schedules",ownerId,conversationId],
    initialPageParam:undefined as string|undefined,
    queryFn:async({pageParam,signal}):Promise<HeldPage>=>chatClient.heldLegacySchedules.query({conversationId,...(pageParam?{cursor:pageParam}:{})},{signal}),
    getNextPageParam:page=>page.nextCursor??undefined,retry:false,staleTime:0,gcTime:0,refetchOnMount:"always",refetchOnWindowFocus:true,
  });
  // This is a separate sender-only endpoint and an additional owner check.
  // Never reuse ordinary messages, composer, search or media caches.
  const items=[...new Map((query.data?.pages??[]).flatMap(page=>page.items)
    .filter(item=>item.senderId===ownerId).map(item=>[item.id,item])).values()];
  return <section aria-label={copy.heldTitle} className="space-y-3 p-3 sm:p-4">
    <p className="text-sm leading-relaxed text-muted-foreground">{copy.heldBoundary}</p>
    {query.isPending?<p role="status">{t("common.loading")}</p>:query.isError?<p role="alert" className="text-sm text-destructive">{t("chat.loadError")}</p>:items.length===0?<p className="text-sm text-muted-foreground">{copy.heldEmpty}</p>:null}
    {query.isSuccess&&<>
      {items.map(item=><article key={item.id} className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3">
        <p className="text-sm font-semibold text-muted-foreground">{copy.heldDraft}</p>
        <p className="text-xs text-muted-foreground">{t("chat.scheduledFor",{date:formatDateTime(item.scheduledAt,language)})}</p>
        {item.content&&<p className="whitespace-pre-wrap break-words text-sm">{item.content}</p>}
        {item.mediaName && <p className="break-all text-xs text-muted-foreground">{item.mediaName}</p>}
      </article>)}
      {query.hasNextPage&&<Button type="button" variant="outline" className="min-h-11" disabled={query.isFetchingNextPage} onClick={()=>void query.fetchNextPage()}>{t("chat.loadEarlier")}</Button>}
    </>}
  </section>;
}

/** Read-only canceled drafts. No automatic copy to an encryption composer,
 * resend or legacy upload. The user may compose a fresh verified message. */
export function NativeHeldSchedulesDisclosure({ownerId,conversationId}:{ownerId:string;conversationId:string}) {
  const {language}=useI18n(), copy=nativeRequiredLegacyCopy(language);
  const [open,setOpen]=useState(false);
  return <details className="rounded-xl border border-border bg-card" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">{copy.heldTitle}</summary>
    {open&&<HeldScheduleList key={JSON.stringify([ownerId,conversationId])} ownerId={ownerId} conversationId={conversationId}/>}
  </details>;
}
