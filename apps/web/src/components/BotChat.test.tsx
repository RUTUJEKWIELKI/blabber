import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { BotChat } from "./BotChat";

vi.mock("@/lib/server-url", () => ({ getServerOrigin: () => "https://api.example.test" }));

const threadId = "6951df8d-f218-48b3-b31d-b89230a4baef";
const messageId = "10093828-9c18-4f69-9a9f-d85a6659bdca";
type Input = { viewerId: string; threadId?: string; content?: string; blocked?: boolean };

function mount(owner = false) {
  localStorage.setItem("incommon:language", "en");
  const mutations: Input[] = [];
  let blocked = false;
  const createdAt = new Date().toISOString();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const target = new URL(url, location.origin);
    const input = JSON.parse(String(init?.body ?? target.searchParams.get("input"))) as Record<string, Input>;
    return Response.json(target.pathname.split("/").at(-1)!.split(",").map((method, index) => {
      const current = input[index]!;
      if (init?.body) mutations.push(current);
      if (method === "botChat.setBlocked") blocked = !!current.blocked;
      const data = method === "botChat.inbox"
        ? { threads: [{ threadId, canReply: true, updatedAt: createdAt }], next: null }
        : {
          threadId, blocked, canSend: !blocked, next: null,
          messages: current.viewerId === "different" ? [] : [
            { id: messageId, fromBot: !owner, content: "Private hello", createdAt },
          ],
        };
      return { result: { data } };
    }));
  });
  const client = new QueryClient();
  const panel = (viewerId: string) => (
    <QueryClientProvider client={client}>
      <BotChat botId="test-bot" viewerId={viewerId} owner={owner} />
    </QueryClientProvider>
  );
  const view = render(panel("viewer"));
  return { mutations, switchViewer: () => view.rerender(panel("different")) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("incommon:language");
});

it("discloses automation, confirms reports, blocks and clears messages and drafts on account change", async () => {
  const ui = userEvent.setup();
  const { mutations, switchViewer } = mount();
  expect(screen.getByText(/connected software can read/)).toBeVisible();
  expect(await screen.findByText("Private hello")).toBeVisible();
  await ui.click(screen.getByRole("button", { name: "Report message" }));
  expect(screen.getByText(/just this message/)).toBeVisible();
  expect(mutations).toEqual([]);
  await ui.click(screen.getByRole("button", { name: "Report message" }));
  await screen.findByText(/Report sent/);
  expect(mutations[0]).toEqual({ botId: "test-bot", viewerId: "viewer", messageId });
  await ui.click(screen.getByRole("button", { name: "Block this chat" }));
  const unblock = await screen.findByRole("button", { name: "Unblock this chat" });
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  await waitFor(() => expect(unblock).toBeEnabled());
  await ui.click(unblock);
  await ui.type(await screen.findByRole("textbox"), "Local draft");
  switchViewer();
  expect(screen.queryByText("Private hello")).not.toBeInTheDocument();
  expect(await screen.findByRole("textbox")).toHaveValue("");
});

it("the operator can reply only in a selected thread and never enters a recipient id", async () => {
  const ui = userEvent.setup();
  const { mutations } = mount(true);
  await ui.click(await screen.findByRole("button", { name: /6951df8d/ }));
  await ui.type(await screen.findByRole("textbox"), "  Thank you  ");
  await ui.click(screen.getByRole("button", { name: "Reply as bot" }));
  await waitFor(() => expect(mutations).toEqual([
    { botId: "test-bot", viewerId: "viewer", threadId, content: "Thank you" },
  ]));
});
