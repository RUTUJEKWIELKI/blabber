import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { AccountSection, AuthorStatsSection, DiscoverySection, SafetySection } from "./settings-sections";

const auth = vi.hoisted(() => ({ changePassword: vi.fn() }));
vi.mock("@/lib/auth-client", () => ({ authClient: auth, getSessionCached: vi.fn() }));
vi.mock("./content-preference-settings", () => ({ ContentPreferenceSettings: () => null }));
vi.mock("@/components/extras/interest-picker", () => ({ InterestPicker: () => null }));
vi.mock("@/components/unique/quiet-settings", () => ({ QuietSettingsSection: () => null }));

function mount(children: ReactNode, data: Record<string, unknown> = {}) {
  localStorage.setItem("incommon:language", "en");
  const mutations: Array<[string, unknown]> = [];
  const queryClient = new QueryClient({defaultOptions:{ queries:{ retry:false, staleTime:Infinity } }});
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const names = new URL(url).pathname.replace("/trpc/", "").split(",");
    return Response.json(names.map((name, i) => {
      if (init?.method === "POST") mutations.push([name, JSON.parse(String(init.body))[i]]);
      return { result: { data: data[name] ?? {} } };
    }));
  });
  render(<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>);
  return mutations;
}
afterEach(() => {vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.clear();});
describe("settings detail sections", () => {
  it("keeps the restricted people and their handles in separate disclosures and only performs the chosen action", async () => {
    const u=userEvent.setup();
    const mutations=mount(<SafetySection viewerId="owner"/>,{"safety.state":{
      mutedWords:["spoilers","score"],followRequests:[{id:"r",name:"Kai",username:"kai"}],
      muted:[{id:"m",name:"River",username:"river"}],blocked:[{id:"b",name:"Poe",username:"poe"}],
    }});
    const muted=await screen.findByDisplayValue("spoilers, score");
    expect(await screen.findByRole("button",{name:"Accept: Kai"})).toBeVisible();
    const blocked=document.getElementById("settings-safety-blocked")!;
    expect(blocked.closest("details")).not.toHaveAttribute("open");
    await u.click(blocked);
    expect(screen.getByText("@poe")).toBeVisible();
    expect(document.getElementById("settings-safety-muted")!.closest("details")).not.toHaveAttribute("open");
    expect(mutations).toEqual([]);
    await u.click(screen.getByRole("button",{name:"Unblock: Poe"}));
    await waitFor(()=>expect(mutations).toContainEqual(["safety.toggleBlock",{userId:"b"}]));
    await u.clear(muted); await u.type(muted," news,  ,weather ");
    await u.click(screen.getByRole("button",{name:"Save muted words"}));
    await waitFor(()=>expect(mutations).toContainEqual(["safety.setMutedWords",{words:["news","weather"]}]));
    expect(mutations).toHaveLength(2);
  });
  it("edits discovery fields independently and keeps the unsaved music draft when region is saved", async () => {
    const u=userEvent.setup();
    const mutations=mount(<DiscoverySection user={{id:"owner"}}/>,{"user.profile":{region:"Warmia",musicStatus:"Evening jazz"}});
    const region=await screen.findByDisplayValue("Warmia"), music=screen.getByRole("textbox",{name:"Music status"});
    await u.clear(music); await u.type(music,"Piano");
    await u.clear(region); await u.type(region,"  Mazury");
    await u.click(screen.getByRole("button",{name:"Save region"}));
    await waitFor(()=>expect(mutations).toEqual([["extras.setRegion",{region:"Mazury"}]]));
    expect(music).toHaveValue("Piano");
    expect(document.getElementById("settings-discover-region")).toContainElement(region);
  });
  it("shows a real daily breakdown without fetching again or making empty activity look like a measurement", async () => {
    const u=userEvent.setup();
    mount(<AuthorStatsSection/>,{"safety.authorStats":[{date:"2026-03-01",posts:2,likes:1,followers:0}]});
    await screen.findByRole("img",{name:/2 posts/});
    const history=document.getElementById("settings-stats-history")!;
    await u.click(history);
    const table=screen.getByRole("table", {name:"Your last 14 days"});
    expect(within(table).getAllByRole("cell").map(item=>item.textContent)).toEqual(["2","1","0"]);
  });
  it("keeps the activity search result focusable during loading and after an empty result, without fabricating a chart", async () => {
    const u=userEvent.setup();
    mount(<AuthorStatsSection/>,{"safety.authorStats":[]});
    const history=document.getElementById("settings-stats-history")!;
    expect(history.tagName).toBe("SUMMARY");
    history.focus(); expect(history).toHaveFocus();
    expect(await screen.findByText("No entries here yet.", {selector:"p.settings-detail-note:not(details > p)"})).toBeVisible();
    expect(document.getElementById("settings-stats-history")).toBe(history);
    await u.click(history);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
  it("submits a valid new password once, revokes other sessions, and does not render duplicate session or export controls", async () => {
    const u=userEvent.setup();
    auth.changePassword.mockResolvedValue({data:{},error:null});
    mount(<AccountSection/>);
    const current=screen.getByLabelText("Current password"), next=screen.getByLabelText("New password");
    const save=screen.getByRole("button",{name:"Change password"});
    expect(save).toBeDisabled();
    await u.type(current,"old credential"); await u.type(next,"too short");
    expect(save).toBeDisabled();
    await u.clear(next); await u.type(next,"a longer fixture password"); await u.click(save);
    await waitFor(()=>expect(auth.changePassword).toHaveBeenCalledWith({currentPassword:"old credential",newPassword:"a longer fixture password",revokeOtherSessions:true}));
    expect(auth.changePassword).toHaveBeenCalledTimes(1); expect(next).toHaveValue(""); expect(current).toHaveValue("");
    expect(screen.queryByRole("button",{name:"Show sessions"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"Download JSON export"})).not.toBeInTheDocument();
  });
});
