import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n";
import { groupFileNotice } from "@/lib/i18n/group-file-notice";
import { setCachedViewer } from "@/lib/viewer-cache";
import type { ConversationDetail } from "./chat-api";
import { NativeRequiredThread } from "./native-required-thread";

const mock = vi.hoisted(() => ({ remove: vi.fn(), leave: vi.fn(), role: vi.fn(), add: vi.fn(), respond: vi.fn(), navigate: vi.fn() }));
vi.mock("@tanstack/react-router", async original => ({
  ...await original<typeof import("@tanstack/react-router")>(),
  useNavigate: () => mock.navigate,
}));
vi.mock("@/utils/trpc", () => ({ trpc:{user:{search:{queryOptions:() => ({queryKey:["people"],queryFn:async()=>[]})}}} }));
vi.mock("./chat-api", () => {
  const withFn = (mutationFn: typeof mock.remove) => ({mutationOptions:(options: object) => ({ ...options,mutationFn })});
  return {
    conversationName: () => "Private group",
    chat: {
      removeMember:withFn(mock.remove), leave:withFn(mock.leave), setRole:withFn(mock.role),
      addMembers:withFn(mock.add), respondRequest:withFn(mock.respond),
    },
  };
});
vi.mock("./native-cutover-gate", () => ({ NativeCutoverGate: () => null }));
vi.mock("./native-closed-thread", () => ({ NativeLegacyArchiveDisclosure: () => null }));

function mount() {
  const room:ConversationDetail = {
    id:"room",name:"Private group",type:"group",imageUrl:null,
    transport:"native-required",plaintextWritesClosed:true,myStatus:"active",myRole:"owner",
    unreadCount:0,lastMessage:null,lastMessageAt:null,
    participants:[
      {id:"a",name:"Alex",username:null,image:null,status:"active",role:"owner"},
      {id:"b",name:"Bea",username:null,image:null,status:"active",role:"member"},
    ],
  };
  localStorage.setItem("incommon:language","en");
  const cache = new QueryClient({defaultOptions:{queries:{retry:false}}});
  setCachedViewer(cache,"a");
  render(<QueryClientProvider client={cache}><I18nProvider><NativeRequiredThread ownerId="a" conversationId="room" conversation={room} onChanged={()=>{}} /></I18nProvider></QueryClientProvider>);
  return userEvent.setup();
}
afterEach(()=>{vi.clearAllMocks();localStorage.clear();});
describe("encrypted group membership changes", () => {
  it("explains the effect for remaining members before removal, role change, inviting and leaving", async () => {
    const user=mount();
    const details=document.querySelector("details");
    expect(details).not.toBeNull();
    await user.click(details!.querySelector("summary")!);
    const note=await screen.findByRole("note");
    const warning=groupFileNotice("en").beforeChange;
    expect(note).toBeVisible();
    expect(note).toHaveTextContent(warning);
    const remove=screen.getByRole("button",{name:"Remove from conversation"});
    expect(remove).toHaveAccessibleDescription(warning);
    expect(screen.getByRole("button", {name:/admin/i})).toHaveAccessibleDescription(warning);
    expect(screen.getByRole("button",{name:/^leave/i})).toHaveAccessibleDescription(warning);
    expect(screen.getByRole("searchbox")).toHaveAccessibleDescription(expect.stringContaining(warning));
    await user.click(remove);
    const confirm=screen.getByRole("group",{name:/remove.*bea/i});
    expect(confirm).toHaveAccessibleDescription(warning);
    expect(mock.remove).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button",{name:"Cancel"}));
    expect(mock.remove).not.toHaveBeenCalled();
    expect(screen.getAllByRole("note")).toHaveLength(1);
    expect(mock.leave).not.toHaveBeenCalled();
    expect(mock.role).not.toHaveBeenCalled();
    expect(mock.add).not.toHaveBeenCalled();
  });
});
