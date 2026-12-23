import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

import { I18nProvider } from "@/lib/i18n";
import { ChannelCatalog } from "./channel-catalog";

const { readCatalog, subscribe, unsubscribe } = vi.hoisted(() => ({
  readCatalog: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn(),
}));
vi.mock("./chat-api", () => ({ chat: {
  channelCatalog: { queryOptions: (input: { query?: string } = {}) => ({
    queryKey: [["chat", "channelCatalog"], { input, type: "query" }], queryFn: () => readCatalog(input),
  }) },
  listConversations: { queryOptions: (input: object) => ({ queryKey: [["chat", "listConversations"], { input, type: "query" }] }) },
  getConversation: { queryOptions: (input: object) => ({ queryKey: [["chat", "getConversation"], { input, type: "query" }] }) },
  subscribe: { mutationOptions: (options: object) => ({ ...options, mutationFn: subscribe }) },
  unsubscribe: { mutationOptions: (options: object) => ({ ...options, mutationFn: unsubscribe }) },
} }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ params, children, className }: { params: { conversationId: string }; children: ReactNode; className?: string }) =>
    <a href={`/messages/${params.conversationId}`} className={className}>{children}</a>,
}));

const channel = (id: string, name: string, myRole: string | null = null) => ({
  id, name, myRole, subscribers: 2, description: "A public place to share ideas.", participants: [],
});
function mount() {
  localStorage.setItem("incommon:language", "en");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidation = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><I18nProvider><ChannelCatalog /></I18nProvider></QueryClientProvider>);
  return { invalidation, user: userEvent.setup() };
}
afterEach(() => { vi.clearAllMocks(); localStorage.clear(); });

describe("channel catalog", () => {
  it("debounces search and does not present previous results as a current match", async () => {
    readCatalog.mockImplementation(async ({ query }) => ({ items: query ? [channel("b", "Photography")] : [channel("a", "Design")] }));
    const { user } = mount();
    expect(await screen.findByRole("link", { name: "Design" })).toBeVisible();
    await user.type(screen.getByRole("searchbox", { name: /Search channels/ }), "photo");
    expect(screen.queryByRole("link", { name: "Design" })).toBeNull();
    expect(await screen.findByRole("link", { name: "Photography" })).toHaveAttribute("href", "/messages/b");
    expect(readCatalog.mock.calls).toEqual([[{}], [{ query: "photo" }]]);
  });

  it("labels subscription actions with channel names and refreshes only chat state", async () => {
    readCatalog.mockResolvedValue({ items: [channel("a", "Design"), channel("b", "Photography", "member"), channel("c", "Workshop", "owner")] });
    subscribe.mockResolvedValue({ subscribed: true });
    unsubscribe.mockResolvedValue({ subscribed: false });
    const { user, invalidation } = mount();
    const join = await screen.findByRole("button", { name: "Subscribe: Design" });
    const owner = screen.getByRole("link", { name: "Workshop" }).closest("li")!;
    expect(within(owner).queryByRole("button")).toBeNull();
    await user.click(join);
    await waitFor(() => expect(subscribe).toHaveBeenCalledWith({ conversationId: "a" }, expect.anything()));
    await waitFor(() => expect(invalidation).toHaveBeenCalledTimes(3));
    expect(invalidation.mock.calls.map(([filter]) => filter?.queryKey)).toEqual([
      [["chat", "channelCatalog"]], [["chat", "listConversations"]], [["chat", "getConversation"], { input: { conversationId: "a" }, type: "query" }],
    ]);
    await user.click(screen.getByRole("button", { name: "Unsubscribe: Photography" }));
    await waitFor(() => expect(unsubscribe).toHaveBeenCalledWith({ conversationId: "b" }, expect.anything()));
  });
});
