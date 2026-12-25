import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider, SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { groupInviteInboxCopy } from "@/lib/i18n/group-invite-inbox";
import { setCachedViewer } from "@/lib/viewer-cache";
import { GroupInvitations } from "./group-invitations";

const { fetchInvites, respond, success, error } = vi.hoisted(() => ({
  fetchInvites: vi.fn(), respond: vi.fn(), success: vi.fn(), error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success, error } }));
vi.mock("@/utils/trpc", () => ({
  trpc: {
    groupInvitations: {
      list: {
        queryOptions: (input: { viewerId: string }) => ({
          queryKey: ["invitations", input], queryFn: () => fetchInvites(input),
        }),
        queryKey: (input: { viewerId: string }) => ["invitations", input],
      },
      respond: { mutationOptions: (callbacks: Record<string, unknown>) => ({ mutationFn: respond, ...callbacks }) },
    },
    chat: { listConversations: { pathKey: () => [["chat", "listConversations"]] } },
  },
}));
const row = { id: "request-a", type: "group", name: "Chess", inviterName: "Jo", inviterUsername: "jo", expiresAt: "2099-12-01T10:00:00Z", privateMessage: "not public", image: "https://example.test/never-fetch" };
function mount(viewer: string | null = "alex") {
  localStorage.setItem("incommon:language", "en");
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setCachedViewer(cache, viewer);
  const component = (owner: string) => <QueryClientProvider client={cache}><I18nProvider><GroupInvitations key={owner} viewerId={owner} /></I18nProvider></QueryClientProvider>;
  const view = render(component("alex"));
  const changeUser = (id: string) => {
    act(() => setCachedViewer(cache, id));
    view.rerender(component(id));
  };
  return { cache, changeUser };
}
afterEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});
describe("group and channel invitation inbox", () => {
  it("only requests the viewer's text summary; rendering a request never joins or opens the thread", async () => {
    fetchInvites.mockResolvedValue([row]);
    mount();
    const region = await screen.findByRole("region", { name: "Group and channel invitations" });
    expect(within(region).getByText("Chess")).toBeVisible();
    expect(within(region).getByText("@jo")).toBeVisible();
    expect(screen.queryByText("not public")).not.toBeInTheDocument();
    expect(within(region).queryByRole("img")).not.toBeInTheDocument();
    expect(within(region).queryByRole("link")).not.toBeInTheDocument();
    expect(fetchInvites).toHaveBeenCalledWith({ viewerId: "alex" });
    expect(respond).not.toHaveBeenCalled();
  });
  it("explains required encryption without implying that invitation acceptance verifies devices", async () => {
    fetchInvites.mockResolvedValue([{...row,transport:"native-required"}]);
    mount();
    expect(await screen.findByText("Encryption required")).toBeVisible();
    expect(screen.getByText("Accepting joins the conversation only. Encryption still requires device verification.")).toBeVisible();
    expect(respond).not.toHaveBeenCalled();
  });
  it("does not accept an invitation during the policy freeze but permits an explicit decline", async()=>{
    fetchInvites.mockResolvedValueOnce([{...row,transport:"native-policy-required",nativePolicyConverted:false}]).mockResolvedValue([]);
    respond.mockResolvedValue({conversationId:null});
    mount();
    expect(await screen.findByText("Encryption transition pending")).toBeVisible();
    expect(screen.getByRole("button",{name:"Accept"})).toBeDisabled();
    expect(respond).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Decline"}));
    await vi.waitFor(()=>expect(respond.mock.calls[0]?.[0]).toEqual({viewerId:"alex",id:row.id,action:"decline"}));
  });
  it.each(["accept", "decline"] as const)("sends %s only on explicit action and removes a resolved invitation", async action => {
    fetchInvites.mockResolvedValueOnce([row]).mockResolvedValue([]);
    respond.mockResolvedValue({ conversationId: action === "accept" ? "room-id" : null });
    const { cache } = mount();
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    fireEvent.click(await screen.findByRole("button", { name: action === "accept" ? "Accept" : "Decline" }));
    await vi.waitFor(() => expect(screen.queryByText("Chess")).not.toBeInTheDocument());
    expect(respond.mock.calls[0]?.[0]).toEqual({ viewerId: "alex", id: row.id, action });
    expect(invalidate.mock.calls.some(([filter]) => JSON.stringify(filter?.queryKey) === JSON.stringify([["chat", "listConversations"]]))).toBe(action === "accept");
  });
  it("explains an unavailable invitation without claiming that the viewer joined", async () => {
    fetchInvites.mockResolvedValueOnce([row]).mockResolvedValue([]);
    respond.mockResolvedValue({ conversationId: null });
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith("This invitation is unavailable."));
    expect(success).not.toHaveBeenCalled();
    expect(screen.queryByText("Chess")).not.toBeInTheDocument();
  });
  it("never fetches if the route still belongs to the previous account", () => {
    mount("different-user");
    expect(fetchInvites).not.toHaveBeenCalled();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
  it("hides private rows immediately when the session switches", async () => {
    fetchInvites.mockImplementation(({ viewerId }) => Promise.resolve(viewerId === "alex" ? [row] : []));
    const { changeUser } = mount();
    await screen.findByText("Chess");
    changeUser("someone-else");
    expect(screen.queryByText("Chess")).not.toBeInTheDocument();
    await vi.waitFor(() => expect(fetchInvites).toHaveBeenCalledWith({ viewerId: "someone-else" }));
    expect(respond).not.toHaveBeenCalled();
  });
  it("offers a retry instead of presenting a failed inbox read as empty", async () => {
    fetchInvites.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([row]);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Chess")).toBeVisible();
  });
  it("has localized consent, sender and inbox text in every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      expect(Object.values(groupInviteInboxCopy(language)).every(value => value.trim().length > 0)).toBe(true);
    }
    expect(groupInviteInboxCopy("pl").heading).toBe("Zaproszenia do grup i kanałów");
  });
});
