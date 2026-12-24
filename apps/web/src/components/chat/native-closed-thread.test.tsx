import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {render,screen,waitFor} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {beforeEach,expect,it,vi} from "vitest";
import {MessageThread} from "./message-thread";
import {threadTransportStorageKey} from "@/lib/e2ee/native-thread-transport";
const mock=vi.hoisted(()=>({detail:vi.fn(),archive:vi.fn(),legacyHook:vi.fn()}));
vi.mock("./chat-api",async importOriginal=>{
 const actual=await importOriginal<typeof import("./chat-api")>();
 return {...actual,chat:{getConversation:{queryOptions:({conversationId}:{conversationId:string})=>({queryKey:["fixture-detail",conversationId],queryFn:mock.detail})}},chatClient:{messages:{query:mock.archive}},useRealtimeConnected:()=>false,useChatEvents:()=>undefined};
});
// If the old thread ever mounts, its Matrix/ordinary hooks would run. These
// tests require that no such hooks mount for native or uncertain closure.
vi.mock("./secure-continuation",()=>({useSecureContinuation:()=>{mock.legacyHook();throw Error("Legacy thread must not mount");},SecureContinuation:()=>null}));
vi.mock("@tanstack/react-router",()=>({Link:({children,...props}:any)=><a href="#" {...props}>{children}</a>,useNavigate:()=>vi.fn()}));
vi.mock("./native-cutover-gate",()=>({NativeCutoverGate:()=> <section aria-label="Native fixture composer"><p>Native messaging unavailable (fixture)</p></section>,NativeCutoverSetup:()=>null}));
const owner="fixture-owner",conversationId="fixture-thread";
const base={id:conversationId,type:"dm",name:"Fixture conversation",imageUrl:null,unreadCount:2,lastMessage:{content:"Untrusted stale preview",mediaType:null,senderId:"other",createdAt:"2026-12-24T00:00:00.000Z"},lastMessageAt:null,myRole:"member",myStatus:"active",participants:[{id:owner,name:"Owner",username:"owner",image:null},{id:"other",name:"Other",username:"other",image:null}]};
const closed={...base,transport:"native",plaintextWritesClosed:true,legacyArchiveVisible:true};
const oldMessage={id:"legacy-1",sender:{id:"other",name:"Other",username:"other",image:null},content:"Authorized legacy fixture",mediaUrl:null,mediaType:null,mediaName:null,replyTo:null,reactions:[],poll:null,myVote:null,editedAt:null,pinnedAt:null,scheduledAt:null,expiresAt:null,createdAt:"2026-12-24T00:00:00.000Z",mine:false};
function mount(){const client=new QueryClient({defaultOptions:{queries:{retry:false}}});return render(<QueryClientProvider client={client}><MessageThread myId={owner} conversationId={conversationId}/></QueryClientProvider>);}
beforeEach(()=>{vi.clearAllMocks();localStorage.clear();mock.archive.mockResolvedValue({items:[oldMessage],nextCursor:null});});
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
