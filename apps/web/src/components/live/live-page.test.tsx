import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { LivePage } from "./live-page";

const api = vi.hoisted(() => ({ status: vi.fn(), rooms: vi.fn(), join: vi.fn(), leave: vi.fn() }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...mod, Link: ({ to, children }: { to: string; children?: React.ReactNode }) => <a href={to}>{children}</a> };
});
vi.mock("@/utils/trpc", () => {
  const q = (key: string, fn: () => unknown) => ({ queryOptions: () => ({ queryKey: [key], queryFn: fn }) });
  const mutation = { mutationOptions: (options: object) => options };
  return {
    trpc: { live: { status:q("status",api.status), listRooms:q("rooms",api.rooms), getDevicePrefs:q("prefs",()=>({})),
      listParticipants:q("participants",()=>({participants:[]})), decideWaiting:mutation, setParticipantRole:mutation, setWaitingRoom:mutation } },
    trpcClient:{live:{createJoinToken:{mutate:api.join},leaveSession:{mutate:api.leave}}},
  };
});

vi.mock("./room-stage", () => ({ RoomStage: () => <div data-testid="stage" /> }));

function open() {
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><I18nProvider><LivePage /></I18nProvider></QueryClientProvider>);
}
afterEach(() => vi.resetAllMocks());

describe("live directory", () => {
  it("does not fetch rooms or offer a creation action when live media is not configured", async () => {
    api.status.mockResolvedValue({ configured: false }); open();
    expect(await screen.findByRole("heading",{name:"Live is unavailable right now"})).toBeVisible();
    expect(screen.queryByRole("button",{name:"Create live room"})).toBeNull();
    expect(api.rooms).not.toHaveBeenCalled(); expect(api.join).not.toHaveBeenCalled();
  });
  it("does not present a failed configuration check as an unconfigured server", async () => {
    api.status.mockRejectedValue(new Error("network")); open();
    expect(await screen.findByRole("heading",{name:"Could not load live rooms."})).toBeVisible();
    expect(screen.queryByText(/cannot start on this server yet/)).toBeNull();
    expect(api.rooms).not.toHaveBeenCalled();
  });
  it("filters actual rooms without joining, polling for media, or requesting a token", async () => {
    api.status.mockResolvedValue({ configured:true });
    const props = { participantCount:2, isPublic:true, waitingRoom:false, host:null, startedAt:null };
    api.rooms.mockResolvedValue({items:[{...props,id:"a",kind:"live",title:"Book club"}, {...props,id:"b",kind:"broadcast",title:"Concert"}]});
    open(); await screen.findByRole("heading",{name:"Book club"});
    fireEvent.click(screen.getByRole("button",{name:"Broadcast"}));
    expect(screen.queryByRole("heading",{name:"Book club"})).toBeNull();
    expect(screen.getByRole("heading",{name:"Concert"})).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"All"}));
    expect(screen.getByRole("heading",{name:"Book club"})).toBeVisible();
    expect(api.join).not.toHaveBeenCalled();
  });
  it("ignores an approval delivered after leaving the waiting room", async () => {
    api.status.mockResolvedValue({ configured:true });
    api.rooms.mockResolvedValue({items:[{
      id:"room",kind:"live",title:"Book club",waitingRoom:true,participantCount:1,
      isPublic:true,host:null,startedAt:null,
    }]});
    const waiting = {kind:"live",sessionId:"session",role:"listener",status:"waiting",configured:true,token:null,url:null,iceServers:[]};
    let approve!: (value:unknown) => void;
    api.join.mockResolvedValueOnce(waiting).mockImplementationOnce(() => new Promise(resolve => {approve = resolve;}));
    api.leave.mockResolvedValue({});
    open(); fireEvent.click(await screen.findByRole("button",{name:"Join"}));
    await screen.findByRole("heading",{name:"Waiting for approval"});
    await waitFor(() => expect(api.join).toHaveBeenCalledTimes(2),{timeout:8000});
    fireEvent.click(screen.getByRole("button",{name:"Leave"}));
    await screen.findByRole("button",{name:"Join"});
    await act(async () => approve({...waiting,status:"approved",token:"fixture",url:"ws://127.0.0.1:8080"}));
    expect(screen.queryByTestId("stage")).toBeNull();
    expect(screen.getByRole("button",{name:"Join"})).toBeVisible();
  }, 12000);

});
