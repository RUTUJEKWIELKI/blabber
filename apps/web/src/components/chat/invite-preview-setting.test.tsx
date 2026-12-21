import { useQuery, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { trpc } from "@/utils/trpc";
import { InvitePreviewSetting } from "./invite-preview-setting";
import type { ConversationDetail } from "./chat-api";

const conversation: ConversationDetail = {
  id: "sample-room", type: "group", name: "Private walk", imageUrl: null,
  unreadCount: 0, lastMessage: null, lastMessageAt: null, participants: [],
  myStatus: "active", myRole: "owner",
};

function mount(overrides: Partial<ConversationDetail> = {}, hasInvite = true) {
  localStorage.setItem("incommon:language", "en");
  const state = { ...conversation, ...overrides };
  const query = trpc.chat.getConversation.queryOptions({ conversationId: conversation.id });
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const fixtureKey: readonly unknown[] = query.queryKey;
  cache.setQueryData(fixtureKey, state);
  let response = Promise.resolve(true);
  const writes: unknown[] = [];
  let saveCalls = 0;
  vi.stubGlobal("fetch", async (target: string, opts: RequestInit) => {
    const request = new URL(target, window.location.origin);
    const raw = JSON.parse(String(opts.body || request.searchParams.get("input") || "{}"));
    const results = await Promise.all(request.pathname.split("/").at(-1)!.split(",").map(async (method, index) => {
      if (method === "chat.setPublicInvitePreview") {
        writes.push(raw[index]);
        saveCalls += 1;
        if (!(await response)) return { error: { message: "Denied", code: -32003, data: { code: "FORBIDDEN" } } };
        state.publicInvitePreview = raw[index].enabled;
        return { result: { data: { enabled: state.publicInvitePreview } } };
      }
      if (method === "chat.getConversation") return { result: { data: { ...state } } };
      throw new Error(`unexpected route: ${request.pathname}`);
    }));
    return Response.json(results);
  });
  function Fixture() {
    const detail = useQuery(query);
    return detail.data && <InvitePreviewSetting conversation={detail.data} viewerId="reader" hasInvite={hasInvite} />;
  }
  render(<QueryClientProvider client={cache}><Fixture /></QueryClientProvider>);
  return { writes, saveCalls: () => saveCalls, user: userEvent.setup(), defer: (promise: Promise<boolean>) => { response = promise; } };
}
afterEach(() => vi.unstubAllGlobals());

describe("public chat invite preview setting", () => {
  it("is off by default, describes public disclosure, and only changes after the authorized response", async () => {
    const { user, writes, defer } = mount();
    const pending = Promise.withResolvers<boolean>();
    defer(pending.promise);
    const control = await screen.findByRole("switch", { name: "Public invite preview" });
    expect(control).not.toBeChecked();
    expect(control).toHaveAccessibleDescription(/Discord and other sites may keep copies/);
    expect(writes).toEqual([]);
    await user.click(control);
    expect(control).not.toBeChecked();
    expect(control).toBeDisabled();
    await waitFor(() => expect(writes).toEqual([{ conversationId: "sample-room", viewerId: "reader", enabled: true }]));
    await act(async () => pending.resolve(true));
    await waitFor(() => expect(control).toBeChecked());
    await waitFor(() => expect(control).toBeEnabled());
    await user.click(control);
    await waitFor(() => expect(control).not.toBeChecked());
    expect(writes).toEqual([
      { conversationId: "sample-room", viewerId: "reader", enabled: true },
      { conversationId: "sample-room", viewerId: "reader", enabled: false },
    ]);
  });

  it("prevents enablement until a link exists but permits disabling without one", async () => {
    const { user, writes } = mount({}, false);
    const control = await screen.findByRole("switch");
    expect(control).toBeDisabled();
    expect(control).toHaveAccessibleDescription(/Create an invite link first/);
    await user.click(control);
    expect(writes).toEqual([]);
  });

  it("can turn a previously active preview off even without an invite", async () => {
    const { user, writes } = mount({ publicInvitePreview: true }, false);
    const control = await screen.findByRole("switch");
    await user.click(control);
    await waitFor(() => expect(control).not.toBeChecked());
    expect(writes).toEqual([{ conversationId: "sample-room", viewerId: "reader", enabled: false }]);
  });

  it("keeps the previous state and reports a failed save", async () => {
    const { user, defer, saveCalls } = mount({ type: "channel", myRole: "admin", publicInvitePreview: true });
    defer(Promise.resolve(false));
    const control = await screen.findByRole("switch");
    await user.click(control);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t save");
    expect(control).toBeChecked();
    expect(saveCalls()).toBe(1);
  });

  it.each([
    { myRole: "member" }, { myRole: "moderator" }, { myStatus: "pending" }, { type: "dm" as const },
  ])("hides controls for an ineligible conversation or role: %o", async (override) => {
    const { writes } = mount({ ...override, publicInvitePreview: true });
    expect(screen.queryByRole("switch")).toBeNull();
    expect(writes).toEqual([]);
  });
});
