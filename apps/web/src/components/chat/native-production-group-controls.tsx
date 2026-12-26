import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Shield } from "lucide-react";
import { Button } from "@blabber/ui/components/button";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeProductionAdmissionCopy } from "@/lib/i18n/native-production-admission";
import { groupReleaseCopy } from "@/lib/i18n/native-group-release";
import { useI18n } from "@/lib/i18n";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { requestStepUp } from "@/lib/step-up";
import { nativeDevicePath } from "@/lib/e2ee/native-dm-config";
import { nativeThreadPath } from "@/lib/e2ee/continuation-path";
import { readGroupAdmission, writeGroupConsent, filePreference, GroupPreferenceError } from "@/lib/e2ee/native-production-group-admission";
import type { ChatParticipant } from "./chat-api";

type GroupProps={ownerId:string;conversationId:string;participants:Pick<ChatParticipant,"id"|"name"|"username">[];onLegacyWriterChange?:(allowed:boolean)=>void;};
const control="inline-flex min-h-11 max-w-full items-center justify-center rounded-lg px-3 text-sm font-medium text-primary-text [overflow-wrap:anywhere] hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
const opts={staleTime:0,gcTime:0,retry:false,refetchOnWindowFocus:true,refetchInterval:30_000} as const;
function useOwner(owner:string){
  const cache=useQueryClient();
  const viewer=useSyncExternalStore(subscribeViewer,()=>cachedViewer(cache));
  return {cache,present:viewer===owner,stillCurrent:()=>cachedViewer(cache)===owner};
}
export function NativeProductionGroupControls(props:GroupProps){
  const {present}=useOwner(props.ownerId);
  return present?<Group key={JSON.stringify([props.ownerId,props.conversationId])} {...props}/>:null;
}
function Group({ownerId,conversationId,participants,onLegacyWriterChange}:GroupProps){
  const {cache,stillCurrent}=useOwner(ownerId), {language,t}=useI18n();
  const copy=groupReleaseCopy(language),account=nativeDmAccountCopy(language),dm=nativeProductionAdmissionCopy(language);
  const key=["native-production-group-admission",ownerId,conversationId];
  const query=useQuery({...opts,queryKey:key,queryFn:({signal})=>readGroupAdmission(ownerId,conversationId,signal)});
  const [review,setReview]=useState<string|null>(null);
  const [problem,setProblem]=useState<GroupPreferenceError["code"]|null>(null), [busy,setBusy]=useState(false);
  const task=useRef<AbortController|null>(null),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;task.current?.abort();};},[]);
  const data=query.isSuccess?query.data:null;
  const roster=data?JSON.stringify([data.rosterVersion,data.memberIds,data.ownApproved]):null;
  const reviewed=!!roster && review===roster;
  const allowed=!!data && !data.converted && !data.ownApproved && !busy && !problem;
  // Full and floating clients share this guard. The permanent backend fence,
  // not this display state, is what protects a converted conversation.
  useLayoutEffect(()=>{onLegacyWriterChange?.(allowed);return()=>onLegacyWriterChange?.(false);},[allowed,onLegacyWriterChange]);
  async function change(){
    if(task.current||!reviewed||!data||!stillCurrent())return;
    const controller=new AbortController();task.current=controller;setBusy(true);setProblem(null);
    try{
      if(!data.ownApproved && !data.acceptingNew)return;
      const next=await writeGroupConsent(ownerId,conversationId,data,data.ownApproved?"withdraw":"approve",controller.signal);
      if(alive.current&&stillCurrent()&&!controller.signal.aborted){cache.setQueryData(key,next);setReview(null);void query.refetch();}
    }catch(e){if(alive.current&&stillCurrent()){
      setProblem(e instanceof GroupPreferenceError?e.code:"unavailable");setReview(null);void query.refetch();
    }}finally{if(task.current===controller)task.current=null;if(alive.current)setBusy(false);}
  }
  async function stepUp(){
    if(task.current||!stillCurrent())return;
    const ctl=new AbortController();task.current=ctl;setBusy(true);
    try{if(await requestStepUp()&&alive.current&&stillCurrent()){setProblem(null);setReview(null);await query.refetch();}}
    catch{if(alive.current)setProblem("unavailable");}
    finally{if(task.current===ctl)task.current=null;if(alive.current)setBusy(false);}
  }
  if(query.isPending)return <p role="status" className="p-2 text-xs text-muted-foreground">{t("common.loading")}</p>;
  if(!data)return <div role="alert" className="px-3 text-sm">{t("chat.loadError")} <button className={control} onClick={()=>{setProblem(null);void query.refetch();}}>{t("common.tryAgain")}</button></div>;
  if(!data.eligible && !data.converted)return null;
  const ready=data.eligible && data.ownApproved && (data.mode==="ready"||data.mode==="active");
  return <section aria-label={copy.group} className="min-w-0 shrink-0 border-b border-border bg-card px-3 py-1 [overflow-wrap:anywhere]" aria-busy={busy}>
    <div className="flex min-h-11 flex-wrap items-center gap-x-2">
      <Shield aria-hidden="true" className="size-4 shrink-0"/>
      <strong className="min-w-0 flex-1 text-sm">{copy.group}</strong>
      {ready&&<a href={nativeThreadPath(conversationId)} className={control}>{dm.setup}</a>}
      {data.ownApproved&&<a href={nativeDevicePath} className={control}>{account.manage}</a>}
      {data.eligible&&(data.acceptingNew||data.ownApproved)&&
        <button type="button" className={control} aria-expanded={reviewed} onClick={()=>setReview(reviewed?null:roster)}>{reviewed?t("common.cancel"):copy.review}</button>}
    </div>
    {!ready&&<p role="status" className="pb-1 text-xs text-muted-foreground">{data.converted?copy.rekey:data.ownApproved?copy.wait:account.plain}</p>}
    {reviewed&&<div className="space-y-2 border-t py-2 text-sm">
      <p>{copy.scope}</p>
      <ul className="flex flex-wrap gap-2" aria-label={copy.review}>{data.memberIds.map(id=>{
        const person=participants.find(p=>p.id===id);
        return <li key={id} className="rounded-md bg-muted px-2 py-1"><bdi>{person?.name || id}</bdi>{person?.name&&<small className="ms-1"><bdi>{person.username?"@"+person.username:id}</bdi></small>}</li>;
      })}</ul>
      <Button type="button" className="min-h-11 max-w-full whitespace-normal" disabled={busy||!!problem} onClick={()=>void change()}>{data.ownApproved?dm.withdraw:copy.approve}</Button>
    </div>}
    {problem==="step_up_required"?<button type="button" className={control} disabled={busy} onClick={()=>void stepUp()}>{t("stepUp.confirmIdentity")}</button>:
      problem&&<div role="alert" className="text-sm">{problem==="stale"?copy.rekey:t("chat.loadError")} <button type="button" className={control} onClick={()=>{setProblem(null);setReview(null);void query.refetch();}}>{t("common.tryAgain")}</button></div>}
  </section>;
}
export function NativeProductionFilePreference({ownerId}:{ownerId:string}){
  const {present}=useOwner(ownerId);
  return present?<FilePreference key={ownerId} ownerId={ownerId}/>:null;
}
function FilePreference({ownerId}:{ownerId:string}){
  const {cache,stillCurrent}=useOwner(ownerId), {language,t}=useI18n();
  const copy=groupReleaseCopy(language),key=["native-production-file-preference",ownerId];
  const query=useQuery({...opts,queryKey:key,queryFn:({signal})=>filePreference(ownerId,signal)});
  const [busy,setBusy]=useState(false), [problem,setProblem]=useState<GroupPreferenceError["code"]|null>(null);
  const op=useRef<AbortController|null>(null),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;op.current?.abort();};},[]);
  async function act(){
    if(op.current||!stillCurrent())return;
    const ctl=new AbortController();op.current=ctl;setBusy(true);
    try{
      if(problem==="step_up_required"){
        if(!await requestStepUp())return;
      }else if(query.isSuccess&&!problem){
        const value=await filePreference(ownerId,ctl.signal,query.data?"withdraw":"approve");
        if(!ctl.signal.aborted&&alive.current&&stillCurrent())cache.setQueryData(key,value);
      }
      if(!ctl.signal.aborted&&alive.current&&stillCurrent()){setProblem(null);void query.refetch();}
    }catch(e){if(alive.current&&stillCurrent())setProblem(e instanceof GroupPreferenceError?e.code:"unavailable");}
    finally{if(op.current===ctl)op.current=null;if(alive.current)setBusy(false);}
  }
  return <section aria-label={copy.files} className="space-y-2 rounded-xl border border-border bg-card p-4 [overflow-wrap:anywhere]">
    <h3 id="settings-account-encrypted-files" className="text-sm font-semibold">{copy.files}</h3>
    <p className="text-sm text-muted-foreground">{copy.fileScope}</p>
    {query.isPending?<p role="status">{t("common.loading")}</p>:<>
      {query.isSuccess&&!problem&&<p role="status" className="text-sm">{t(query.data?"common.on":"common.off")}</p>}
      {(query.isError||problem==="unavailable")&&<p role="alert">{t("chat.loadError")}</p>}
      <Button type="button" className="min-h-11 max-w-full whitespace-normal" disabled={busy} variant="outline" onClick={()=>void act()}>{problem==="step_up_required"?t("stepUp.confirmIdentity"):query.isError||problem?t("common.tryAgain"):query.data?copy.disableFiles:copy.allowFiles}</Button>
    </>}
  </section>;
}
