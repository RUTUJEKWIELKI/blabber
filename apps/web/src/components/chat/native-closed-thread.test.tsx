import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {act,render,screen,waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {beforeEach,expect,it,vi} from "vitest";
import {MessageThread} from "./message-thread";
import {setCachedViewer} from "@/lib/viewer-cache";
import {threadTransportStorageKey} from "@/lib/e2ee/native-thread-transport";
const mock=vi.hoisted(()=>({wide:false,isolated:false,cutover:false,groupEnabled:false,detail:vi.fn(),archive:vi.fn(),legacyHook:vi.fn(),respond:vi.fn(),held:vi.fn(),people:vi.fn(),invite:vi.fn()}));
vi.mock("@/lib/e2ee/native-dm-config",async original=>({...await original<typeof import("@/lib/e2ee/native-dm-config")>(),nativeGroupWide16Enabled:()=>mock.wide,nativeGroupEnabled:()=>mock.groupEnabled,nativeGroupCutoverEnabled:()=>mock.cutover}));
vi.mock("@/lib/e2ee/document-boundary",async original=>({...await original<typeof import("@/lib/e2ee/document-boundary")>(),secureDocumentLoaded:()=>mock.isolated}));
vi.mock("@/utils/trpc",async importOriginal=>{
 const actual=await importOriginal<typeof import("@/utils/trpc")>();
 return {...actual,trpc:new Proxy(actual.trpc,{get(target,key,receiver){
  if(key==="user")return new Proxy(actual.trpc.user,{get(user,field,receiver){
   if(field==="search")return {queryOptions:(input:object)=>({queryKey:["fixture-people",input],queryFn:mock.people})};
   return Reflect.get(user,field,receiver);
  }});
  return Reflect.get(target,key,receiver);
 }})};
});
vi.mock("./chat-api",async importOriginal=>{
 const actual=await importOriginal<typeof import("./chat-api")>();
 return {...actual,chat:{getConversation:{queryOptions:({conversationId}:{conversationId:string})=>({queryKey:["fixture-detail",conversationId],queryFn:mock.detail})},respondRequest:{mutationOptions:(options:any)=>({...options,mutationFn:mock.respond})},addMembers:{mutationOptions:(options:any)=>({...options,mutationFn:mock.invite})},removeMember:{mutationOptions:(options:any)=>({...options,mutationFn:vi.fn()})},setRole:{mutationOptions:(options:any)=>({...options,mutationFn:vi.fn()})},leave:{mutationOptions:(options:any)=>({...options,mutationFn:vi.fn()})}},chatClient:{messages:{query:mock.archive},heldLegacySchedules:{query:mock.held}},useRealtimeConnected:()=>false,useChatEvents:()=>undefined};
});
// If the old thread ever mounts, its Matrix/ordinary hooks would run. These
// tests require that no such hooks mount for native or uncertain closure.
vi.mock("./secure-continuation",()=>({useSecureContinuation:()=>{mock.legacyHook();throw Error("Legacy thread must not mount");},SecureContinuation:()=>null}));
vi.mock("@tanstack/react-router",()=>({Link:({children,...props}:any)=><a href="#" {...props}>{children}</a>,useNavigate:()=>vi.fn()}));
vi.mock("./native-cutover-gate",()=>({NativeCutoverGate:({requiredPending,requiredLegacy}: {requiredPending?:boolean;requiredLegacy?:boolean})=> <section aria-label={requiredLegacy?"Converted fixture setup":requiredPending?"Required fixture setup":"Native fixture composer"}><p>Native messaging unavailable (fixture)</p></section>,NativeCutoverSetup:()=>null}));
const owner="fixture-owner",conversationId="fixture-thread";
const base={id:conversationId,type:"dm",name:"Fixture conversation",imageUrl:null,unreadCount:2,lastMessage:{content:"Untrusted stale preview",mediaType:null,senderId:"other",createdAt:"2026-12-24T00:00:00.000Z"},lastMessageAt:null,myRole:"member",myStatus:"active",participants:[{id:owner,name:"Owner",username:"owner",image:null},{id:"other",name:"Other",username:"other",image:null}]};
const closed={...base,transport:"native",plaintextWritesClosed:true,legacyArchiveVisible:true};
const oldMessage={id:"legacy-1",sender:{id:"other",name:"Other",username:"other",image:null},content:"Authorized legacy fixture",mediaUrl:null,mediaType:null,mediaName:null,replyTo:null,reactions:[],poll:null,myVote:null,editedAt:null,pinnedAt:null,scheduledAt:null,expiresAt:null,createdAt:"2026-12-24T00:00:00.000Z",mine:false};
function mount(compact=false,isolatedNative=false){const client=new QueryClient({defaultOptions:{queries:{retry:false}}});setCachedViewer(client,owner);return {...render(<QueryClientProvider client={client}><MessageThread myId={owner} conversationId={conversationId} compact={compact} isolatedNative={isolatedNative}/></QueryClientProvider>),client};}
beforeEach(()=>{mock.wide=false;mock.isolated=false;mock.cutover=false;mock.groupEnabled=false;vi.clearAllMocks();localStorage.clear();mock.archive.mockResolvedValue({items:[oldMessage],nextCursor:null});mock.respond.mockResolvedValue({accepted:true});mock.held.mockResolvedValue({items:[],nextCursor:null});mock.people.mockResolvedValue([]);mock.invite.mockResolvedValue({});});
it("mounts native closed thread rather than any ordinary writer and keeps authorized history in a separate read-only disclosure",async()=>{
 mock.detail.mockResolvedValue(closed);const user=userEvent.setup();mount();
 expect(await screen.findByRole("region",{name:"Native fixture composer"})).toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
 expect(screen.queryByRole("button",{name:"Send"})).not.toBeInTheDocument();
 expect(screen.queryByText("Untrusted stale preview")).not.toBeInTheDocument();
 await user.click(screen.getByText("Read-only history · Not end-to-end encrypted",{exact:true}));
 expect(await screen.findByText("Authorized legacy fixture",{exact:true})).toBeInTheDocument();
 expect(screen.getByRole("region",{name:"Read-only history · Not end-to-end encrypted"})).toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"Send"})).not.toBeInTheDocument();expect(mock.legacyHook).not.toHaveBeenCalled();
 expect(localStorage.getItem(threadTransportStorageKey(owner,conversationId))).toBe("native");
});
it("never exposes unauthorized archive or an ordinary writer after stale legacy data on a fresh mount",async()=>{
 localStorage.setItem(threadTransportStorageKey(owner,conversationId),"native");mock.detail.mockResolvedValue({...base,transport:"legacy",plaintextWritesClosed:false,legacyArchiveVisible:true});mount();
 expect(await screen.findByRole("region",{name:"Native fixture composer"})).toBeInTheDocument();
 expect(screen.getByText("Legacy history is not available to this account.")).toBeInTheDocument();
 expect(mock.archive).not.toHaveBeenCalled();expect(mock.legacyHook).not.toHaveBeenCalled();
});
it("does not probe Matrix or mount native content on a contradictory closed discriminator",async()=>{
 mock.detail.mockResolvedValue({...base,transport:"legacy",plaintextWritesClosed:true,legacyArchiveVisible:true});mount();
 expect(await screen.findByRole("alert")).toHaveTextContent("Encrypted messaging is unavailable. Ordinary sending remains closed.");
 expect(screen.queryByRole("region",{name:"Native fixture composer"})).not.toBeInTheDocument();expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});
it("a current native participant without cutoff ACL receives no historical query",async()=>{
 mock.detail.mockResolvedValue({...closed,legacyArchiveVisible:false});mount();
 expect(await screen.findByRole("region",{name:"Native fixture composer"})).toBeInTheDocument();
 expect(screen.getByText("Legacy history is not available to this account.")).toBeInTheDocument();expect(mock.archive).not.toHaveBeenCalled();expect(mock.legacyHook).not.toHaveBeenCalled();
});

const required={...base,transport:"native-required",plaintextWritesClosed:true,legacyArchiveVisible:false,participants:base.participants.map(person=>({...person,status:"active"}))};
it("mounts mandatory setup in the normal route, with no ordinary writer or legacy archive",async()=>{
 mock.detail.mockResolvedValue(required);mount();
 expect(await screen.findByText("Encryption required")).toBeInTheDocument();
 expect(await screen.findByRole("region",{name:"Required fixture setup"})).toBeInTheDocument();
 expect(screen.getByText("No ordinary message history exists for this conversation.")).toBeInTheDocument();
 expect(screen.queryByText("Read-only history · Not end-to-end encrypted")).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
 expect(localStorage.getItem(threadTransportStorageKey(owner,conversationId))).toBe("native-required");
});
it("never opens setup or plaintext until pending DM membership is accepted explicitly",async()=>{
 mock.detail.mockResolvedValue({...required,myStatus:"request",participants:[{...required.participants[0],status:"request"},required.participants[1]]});const user=userEvent.setup();mount();
 expect(await screen.findByText("Accepting joins the conversation only. Encryption still requires device verification.")).toBeInTheDocument();
 expect(screen.queryByRole("region",{name:"Required fixture setup"})).not.toBeInTheDocument();
 expect(mock.respond).not.toHaveBeenCalled();
 await user.click(screen.getByRole("button",{name:"Accept"}));
 await waitFor(()=>expect(mock.respond).toHaveBeenCalledWith({conversationId,accept:true},expect.anything()));
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});
it("shows actionable waiting for sender and one-person group instead of failed crypto setup",async()=>{
 mock.detail.mockResolvedValue({...required,participants:[required.participants[0],{...required.participants[1],status:"request"}]});mount();
 expect(await screen.findByText("Waiting for at least one other member to accept.")).toBeInTheDocument();
 expect(screen.queryByRole("region",{name:"Required fixture setup"})).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();
});
it("required marker persists even if a stale server response says ordinary",async()=>{
 localStorage.setItem(threadTransportStorageKey(owner,conversationId),"native-required");
 mock.detail.mockResolvedValue({...base,transport:"legacy",plaintextWritesClosed:false,legacyArchiveVisible:true});mount();
 expect(await screen.findByRole("alert")).toHaveTextContent("Encrypted setup is unavailable. Sending remains locked.");
 expect(screen.queryByRole("region",{name:"Required fixture setup"})).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});

const policyGap={...required,transport:"native-policy-required",nativePolicyConverted:false,plaintextWritesClosed:false,legacyArchiveVisible:false};
const convertedPolicy={...policyGap,nativePolicyConverted:true,plaintextWritesClosed:true,legacyArchiveVisible:true};
it("freezes an existing private chat before marker materialization, even with contradictory old archive ACL",async()=>{
 mock.detail.mockResolvedValue({...policyGap,legacyArchiveVisible:true});mount();
 expect(await screen.findByText("Encryption transition pending")).toBeInTheDocument();
 expect(screen.getByText("Encryption setup is unavailable. Ordinary sending remains locked.")).toBeInTheDocument();
 expect(screen.queryByRole("region",{name:"Converted fixture setup"})).not.toBeInTheDocument();
 expect(screen.queryByText("Read-only history · Not end-to-end encrypted")).not.toBeInTheDocument();
 expect(screen.queryByText("Canceled scheduled drafts")).not.toBeInTheDocument();
 expect(localStorage.getItem(threadTransportStorageKey(owner,conversationId))).toBe("native-policy-required");
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();expect(mock.held).not.toHaveBeenCalled();
});
it("never restores the ordinary composer after a policy freeze was seen in a previous document",async()=>{
 localStorage.setItem(threadTransportStorageKey(owner,conversationId),"native-policy-required");
 mock.detail.mockResolvedValue({...base,transport:"legacy",plaintextWritesClosed:false,legacyArchiveVisible:true});mount();
 expect(await screen.findByRole("alert")).toHaveTextContent("Encryption setup is unavailable. Ordinary sending remains locked.");
 expect(screen.queryByRole("region",{name:"Converted fixture setup"})).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();expect(mock.held).not.toHaveBeenCalled();
});
it("requires a fresh converted marker and exposes only explicit published archive and owner-canceled draft queries",async()=>{
 mock.detail.mockResolvedValue(convertedPolicy);
 mock.held.mockResolvedValue({items:[
 {id:"held-mine",senderId:owner,content:"Original canceled sender text",createdAt:"2026-12-24T00:00:00.000Z",scheduledAt:"2026-12-25T01:00:00.000Z",mediaName:"original.pdf",mediaUrl:"https://example.test/never-fetch"},
 {id:"held-other",senderId:"other",content:"Other person's unreleased draft",createdAt:"2026-12-24T00:00:00.000Z",scheduledAt:"2026-12-25T01:00:00.000Z"}],nextCursor:null});
 const user=userEvent.setup();mount();
 expect(await screen.findByRole("region",{name:"Converted fixture setup"})).toBeInTheDocument();
 expect(screen.getByText("Encryption required")).toBeInTheDocument();
 expect(screen.getByText("Ordinary sending is closed. New messages require verified encryption. Earlier ordinary messages remain server-readable in the separate legacy archive.")).toBeInTheDocument();
 expect(mock.archive).not.toHaveBeenCalled();expect(mock.held).not.toHaveBeenCalled();expect(mock.legacyHook).not.toHaveBeenCalled();
 await user.click(screen.getByText("Read-only history · Not end-to-end encrypted",{exact:true}));
 expect(await screen.findByText("Authorized legacy fixture")).toBeInTheDocument();expect(mock.held).not.toHaveBeenCalled();
 await user.click(screen.getByText("Canceled scheduled drafts",{exact:true}));
 expect(await screen.findByText("Original canceled sender text")).toBeInTheDocument();
 expect(screen.getByText("Canceled draft — not sent")).toBeInTheDocument();
 expect(screen.getByText("original.pdf")).toBeInTheDocument();
 expect(screen.queryByText("Other person's unreleased draft")).not.toBeInTheDocument();
 expect(screen.queryByRole("link",{name:"original.pdf"})).not.toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"Send"})).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();
});
it("never exposes an archive or canceled draft disclosure to a new member outside the cutoff audience",async()=>{
 mock.detail.mockResolvedValue({...convertedPolicy,legacyArchiveVisible:false});mount();
 expect(await screen.findByRole("region",{name:"Converted fixture setup"})).toBeInTheDocument();
 expect(screen.getByText("Legacy history is not available to this account.")).toBeInTheDocument();
 expect(screen.queryByText("Canceled scheduled drafts")).not.toBeInTheDocument();expect(mock.held).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});
it("treats a purported conversion without physical fence as unavailable, not verified",async()=>{
 mock.detail.mockResolvedValue({...convertedPolicy,plaintextWritesClosed:false});mount();
 expect(await screen.findByRole("alert")).toHaveTextContent("Encryption setup is unavailable. Ordinary sending remains locked.");
 expect(screen.queryByRole("region",{name:"Converted fixture setup"})).not.toBeInTheDocument();expect(mock.archive).not.toHaveBeenCalled();expect(mock.held).not.toHaveBeenCalled();expect(mock.legacyHook).not.toHaveBeenCalled();
});
it("allows rejecting a pending DM request during the global migration without offering acceptance yet", async()=>{
 mock.detail.mockResolvedValue({...policyGap,myStatus:"request"});const user=userEvent.setup();mount();
 expect(await screen.findByRole("button",{name:"Accept"})).toBeDisabled();
 expect(screen.getByRole("button",{name:"Decline"})).toBeEnabled();
 await user.click(screen.getByRole("button",{name:"Decline"}));
 await waitFor(()=>expect(mock.respond).toHaveBeenCalledWith({conversationId,accept:false},expect.anything()));
 expect(mock.legacyHook).not.toHaveBeenCalled();
});
it("retains oversized existing group membership instead of silently removing members or mounting an impossible group writer",async()=>{
 const people=Array.from({length:5},(_,i)=>({id:i===0?owner:"member-"+i,name:"Member "+i,username:null,image:null,status:"active",role:i===0?"owner":"member"}));
 mock.detail.mockResolvedValue({...convertedPolicy,type:"group",name:"Existing big group",myRole:"owner",participants:people});mount();
 expect(await screen.findByText("This conversation exceeds the current limit of 4 members. Nobody was removed. Ordinary sending stays locked.")).toBeInTheDocument();
 expect(screen.queryByRole("region",{name:"Converted fixture setup"})).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();
});

it.each([closed, required, convertedPolicy])("keeps the compact thread read-only and links to canonical setup", async detail=>{
 mock.detail.mockResolvedValue(detail);mount(true);
 await screen.findByRole("link");
 expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
 expect(screen.queryByRole("button",{name:"Send"})).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});
it("never displays cached content for a different thread identifier on either surface", async()=>{
 mock.detail.mockResolvedValue({...closed,id:"other-thread"});
 const view=mount(true);await screen.findByRole("alert");
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
 view.unmount();mount();await screen.findByRole("alert");
 expect(screen.queryByRole("region",{name:"Native fixture composer"})).not.toBeInTheDocument();
});
it("unmounts the encrypted surface immediately on session ownership change",async()=>{
 mock.detail.mockResolvedValue(closed);const {client}=mount();
 await screen.findByRole("region",{name:"Native fixture composer"});
 act(()=>setCachedViewer(client,"different-account"));
 expect(screen.queryByRole("region",{name:"Native fixture composer"})).not.toBeInTheDocument();
 expect(mock.archive).not.toHaveBeenCalled();expect(mock.legacyHook).not.toHaveBeenCalled();
});

it("allows a signed setup check for an eight-member converted group even if a same-origin GET omitted its optional hint",async()=>{
 const people=Array.from({length:8},(_,i)=>({id:i===0?owner:"member-"+i,name:"Member "+i,username:null,image:null,status:"active",role:i===0?"owner":"member"}));
 const detail={...convertedPolicy,type:"group",isPublic:false,participants:people,nativeWide16Available:true};
 mock.detail.mockResolvedValue(detail);
 let view=mount();expect(await screen.findByText(/current limit of 4 members/)).toBeInTheDocument();view.unmount();
 mock.wide=true;mock.detail.mockResolvedValue({...detail,nativeWide16Available:undefined});
 view=mount();expect(await screen.findByRole("region",{name:"Converted fixture setup"})).toBeInTheDocument();view.unmount();
 mock.detail.mockResolvedValue(detail);
 view=mount();expect(await screen.findByRole("region",{name:"Converted fixture setup"})).toBeInTheDocument();view.unmount();
 mock.detail.mockResolvedValue({...detail,participants:[...people,{...people[0],id:"extra"}]});
 mount();expect(await screen.findByText(/current limit of 8 members/)).toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});

it("does not upgrade a birth policy group from an unrelated presentation hint",async()=>{
 mock.wide=true;
 const people=Array.from({length:5},(_,i)=>({id:i===0?owner:"member-"+i,name:"Member "+i,username:null,image:null,status:"active",role:i===0?"owner":"member"}));
 mock.detail.mockResolvedValue({...required,type:"group",participants:people,nativeWide16Available:true});mount();
 expect(await screen.findByText(/current limit of 4 members/)).toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});

const wideRoster=(count:number)=>Array.from({length:count},(_,i)=>({id:i===0?owner:"member-"+i,name:"Member "+i,username:null,image:null,status:"active",role:i===0?"owner":"member"}));
function managementDetail(count=5){return {...convertedPolicy,type:"group",name:"Converted group",myRole:"owner",isPublic:false,participants:wideRoster(count),nativeWide16Available:true};}
async function openMembers(){
 const user=userEvent.setup(); const summary = await screen.findByText(/^\d+ members$/i,{selector:"summary"});
 await user.click(summary); await screen.findByRole("region",{name:/^\d+ members$/i}); return user;
}
it("uses an affirmative authenticated detail hint to offer a consent-based invitation after member four",async()=>{
 mock.wide=true;mock.detail.mockResolvedValue(managementDetail());mock.people.mockResolvedValue([{id:"new-member",name:"Next Member",image:null}]);mount();
 const user=await openMembers(); expect(screen.getByText(/People only join after they accept/)).toBeVisible();
 expect(screen.getByText(/Encryption still requires device verification/)).toBeVisible();
 expect(mock.invite).not.toHaveBeenCalled();await user.type(screen.getByRole("searchbox",{name:"Invite people"}),"Next");
 await user.click(await screen.findByRole("button",{name:"Invite people: Next Member"}));
 await waitFor(()=>expect(mock.invite).toHaveBeenCalledWith({conversationId,userIds:["new-member"]},expect.anything()));
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(screen.queryByRole("button",{name:"Send"})).not.toBeInTheDocument();
});
it.each([
 {label:"an absent authenticated hint",wide:true,detail:{...managementDetail(),nativeWide16Available:undefined}},
 {label:"a disabled web capability",wide:false,detail:managementDetail()},
 {label:"a full group",wide:true,detail:managementDetail(8)},
 {label:"an ordinary member",wide:true,detail:{...managementDetail(),myRole:"member"}},
 {label:"an incomplete conversion",wide:true,detail:{...managementDetail(),nativePolicyConverted:false,plaintextWritesClosed:false}},
])("does not offer invitation after member four with $label",async({wide,detail})=>{
 mock.wide=wide;mock.detail.mockResolvedValue(detail);mount();await openMembers();
 expect(screen.queryByRole("searchbox",{name:"Invite people"})).not.toBeInTheDocument();
 expect(mock.people).not.toHaveBeenCalled();expect(mock.invite).not.toHaveBeenCalled();
});

it.each([closed,required,convertedPolicy])("reuses the verified canonical thread on the scoped native document",async detail=>{
 mock.isolated=true;mock.groupEnabled=true;mock.detail.mockResolvedValue(detail);mount(false,true);
 expect(await screen.findByRole("region",{name:/fixture (composer|setup)$/i})).toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});
it.each([
 {...base,transport:"matrix",plaintextWritesClosed:true},
 {...base,transport:"legacy",type:"channel",isPublic:false,plaintextWritesClosed:false},
 {...base,transport:"legacy",type:"group",isPublic:true,plaintextWritesClosed:false},
 {...base,transport:"legacy",plaintextWritesClosed:false},
])("never mounts an ordinary or alternate writer in the secure native document",async detail=>{
 mock.isolated=true;mock.groupEnabled=true;mock.detail.mockResolvedValue(detail);mount(false,true);
 expect(await screen.findByRole("alert")).toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});
it("permits explicit cutover setup only, not plaintext, on the secure document",async()=>{
 mock.isolated=true;mock.groupEnabled=true;mock.cutover=true;mock.detail.mockResolvedValue({...base,transport:"legacy",plaintextWritesClosed:false});mount(false,true);
 expect(await screen.findByRole("region",{name:"Native fixture composer"})).toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();expect(mock.archive).not.toHaveBeenCalled();
});
it("rejects SPA-only secure intent without a fresh scoped document",async()=>{
 mock.groupEnabled=true;mock.detail.mockResolvedValue(closed);mount(false,true);
 expect(await screen.findByRole("alert")).toBeInTheDocument();expect(screen.queryByRole("region",{name:"Native fixture composer"})).not.toBeInTheDocument();
 expect(mock.legacyHook).not.toHaveBeenCalled();
});
