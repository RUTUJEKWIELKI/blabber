import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { SecureContinuation, continuationKey, continuationPath, useSecureContinuation } from "./secure-continuation";
import type { ConversationDetail } from "./chat-api";
import type { SecureConversationStatus } from "@/lib/e2ee/conversation-status";

const ctx = vi.hoisted(()=>({enabled:true, status:vi.fn(), action:vi.fn()}));
vi.mock("@/lib/e2ee/pilot-config",()=>({
  get conversationCutoverBuild(){return ctx.enabled;},managedSecurePilot:true,pilotHomeserver:()=>"https://matrix.test",SECURE_INBOX_PATH:"/secure-messages",
}));
vi.mock("@/lib/e2ee/conversation-status",()=>({secureConversationStatus:ctx.status,secureConversationAction:ctx.action}));
const conversationId="c1", owner="alice";
const c=secureContinuationCopy("en");
const conversation={id:conversationId,type:"dm",myStatus:"active",participants:[{id:owner},{id:"bob"}]} as ConversationDetail;
const status=(partial:Partial<SecureConversationStatus>={}):SecureConversationStatus=>({conversationId,epoch:null,state:"unrequested",memberCount:2,consentCount:0,consented:false,plaintextClosed:false,roomId:null,generationRef:null,...partial});
const pending=(partial:Partial<SecureConversationStatus>={})=>status({state:"pending",epoch:1,...partial});
function Demo({value}:{value:ConversationDetail}){
  const continuation=useSecureContinuation(owner,conversationId,value);
  return <><SecureContinuation ownerId={owner} conversationId={conversationId} continuation={continuation} onChanged={()=>undefined}/>
    {continuation.readOnly?<p>read-only fixture</p>:<textarea aria-label="ordinary fixture"/>}</>;
}
function open(value=conversation) {
  const qc=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const node=(v:ConversationDetail)=><QueryClientProvider client={qc}><I18nProvider><Demo value={v}/></I18nProvider></QueryClientProvider>;
  const view=render(node(value));
  return {qc,...view,update:(v:ConversationDetail)=>view.rerender(node(v))};
}
beforeEach(()=>{localStorage.setItem("incommon:language","en");ctx.enabled=true;ctx.status.mockReset().mockResolvedValue(status());ctx.action.mockReset();});
afterEach(()=>{localStorage.clear();});
describe("ordinary thread continuation controls",()=>{
  it("requests and consents separately, with the exact current epoch and account",async()=>{
    ctx.action.mockResolvedValueOnce(pending()).mockResolvedValueOnce(pending({consentCount:1,consented:true})).mockResolvedValueOnce(pending());
    const view=open();
    await screen.findByRole("textbox",{name:"ordinary fixture"});
    const disclosure=screen.getByText(c.title).closest("details")!;disclosure.open=true;
    fireEvent.click(await screen.findByRole("button",{name:c.request}));
    const agree=await screen.findByRole("button",{name:c.agree});
    expect(ctx.action).toHaveBeenNthCalledWith(1,"request",{conversationId,expectedOwnerId:owner},expect.any(AbortSignal));
    expect(screen.getByRole("textbox",{name:"ordinary fixture"})).toBeInTheDocument();
    fireEvent.click(agree);
    const withdraw=await screen.findByRole("button",{name:c.withdraw});
    expect(ctx.action).toHaveBeenNthCalledWith(2,"consent",{conversationId,expectedOwnerId:owner,epoch:1,agree:true},expect.any(AbortSignal));
    expect(screen.getByRole("link",{name:c.setup})).toHaveAttribute("href",continuationPath(conversationId));
    fireEvent.click(withdraw);
    await screen.findByRole("button",{name:c.agree});
    expect(ctx.action).toHaveBeenNthCalledWith(3,"consent",{conversationId,expectedOwnerId:owner,epoch:1,agree:false},expect.any(AbortSignal));
    expect(view.qc.getQueryData(continuationKey(owner,conversationId))).toMatchObject({consented:false});
  });
  it("provides an enrollment route when the roster is not yet eligible",async()=>{
    ctx.status.mockResolvedValue(status({state:"unsupported"}));open();
    expect(await screen.findByRole("link",{name:c.setup})).toHaveAttribute("href",continuationPath(conversationId));
    expect(screen.queryByRole("button",{name:c.request})).not.toBeInTheDocument();
  });
  it("closes permanently when activation is observed and does not reopen on stale status or feature flag rollback",async()=>{
    ctx.status.mockResolvedValue(status({state:"active",epoch:2,plaintextClosed:true,consented:true,consentCount:2}));
    const view=open();await screen.findByRole("link",{name:c.open});
    expect(screen.queryByRole("textbox",{name:"ordinary fixture"})).not.toBeInTheDocument();
    expect(screen.getByText(c.archive)).toBeVisible();
    expect(screen.getByRole("link",{name:c.open})).toHaveAttribute("href",continuationPath(conversationId));
    ctx.enabled=false;
    act(()=>view.qc.setQueryData(continuationKey(owner,conversationId),status()));
    view.update(conversation);
    expect(screen.getByText("read-only fixture")).toBeVisible();
    expect(screen.queryByRole("textbox",{name:"ordinary fixture"})).not.toBeInTheDocument();
  });
  it("honors the server fence even when status fails and the pilot is disabled",async()=>{
    ctx.enabled=false;ctx.status.mockRejectedValue(new Error("network"));open({...conversation,plaintextWritesClosed:true});
    expect(screen.getByText(c.archive)).toBeVisible();expect(screen.getByText("read-only fixture")).toBeVisible();
    await waitFor(()=>expect(ctx.status).toHaveBeenCalledOnce());
    expect(screen.queryByRole("textbox",{name:"ordinary fixture"})).not.toBeInTheDocument();
    expect(screen.queryByRole("link",{name:c.open})).not.toBeInTheDocument();
  });
  it("never enables the ordinary composer while the cutover status is missing or unavailable",async()=>{
    ctx.status.mockRejectedValue(new Error("network"));open();
    expect(screen.queryByRole("textbox",{name:"ordinary fixture"})).not.toBeInTheDocument();
    await screen.findByRole("alert");
    expect(screen.queryByRole("textbox",{name:"ordinary fixture"})).not.toBeInTheDocument();
  });
  it("does not offer cutover for a channel",()=>{
    open({...conversation,type:"channel"});expect(screen.queryByText(c.title)).not.toBeInTheDocument();expect(ctx.status).not.toHaveBeenCalled();
  });
  it("keeps all consent and archival copy complete for every locale",()=>{
    for(const language of SUPPORTED_LANGUAGES){
      expect(Object.keys(secureContinuationCopy(language))).toEqual(Object.keys(c));
      expect(Object.values(secureContinuationCopy(language)).every(s=>s.trim().length>0)).toBe(true);
    }
  });
});
