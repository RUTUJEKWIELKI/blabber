import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { chatDraftKey } from "@/lib/chat-ui";
import { I18nProvider } from "@/lib/i18n";
import { ChatComposer } from "./composer";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const textbox = () => screen.getByRole("textbox", { name: "Write a message…" });
const edit = (value: string) => fireEvent.change(textbox(), { target: { value } });
const attach = (name: string) => fireEvent.change(screen.getByLabelText("Attach a file", { selector: "input" }), {
  target: { files: [new File(["private"], name, { type: "text/plain" })] },
});
const enter = () => fireEvent.keyDown(textbox(), { key: "Enter" });
const key = chatDraftKey("alice", "sample");
const stored = () => JSON.parse(localStorage.getItem(key) ?? "null");

function setup({ send, upload, compact }: { send?: Promise<void>; upload?: Promise<void>; compact?: boolean } = {}) {
  localStorage.setItem("incommon:language", "en");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Typing and sending may share one tRPC batch.
  const network = vi.fn(async (url: string) => {
    if (url === "https://upload.example.test/") {
      await upload;
      return new Response(null);
    }
    const calls = decodeURIComponent(new URL(url).pathname).split(",");
    if (calls.some((call) => call.includes("chat.sendMessage"))) await send;
    return Response.json(calls.map((call) => ({ result: { data: call.includes("upload.createPresignedUpload")
      ? { uploadUrl: "https://upload.example.test/", key: "test-key" } : {} } })));
  });
  vi.stubGlobal("fetch", network);
  const optimistic = vi.fn();
  const failed = vi.fn();
  const view = (accountId: string, conversationId: string) => (
    <QueryClientProvider client={client}>
      <I18nProvider>
        <ChatComposer compact={compact} accountId={accountId} conversationId={conversationId} onOptimistic={optimistic} onOptimisticError={failed} />
      </I18nProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(view("alice", "sample"));
  return {
    optimistic, failed, network, client,
    switchTo: (owner: string, thread = "sample") => rerender(view(owner, thread)),
  };
}

describe("chat composer", () => {
  it("keeps all extra composer tools tucked away, including while typing, and opens formatting only on request", async () => {
    const user = userEvent.setup();
    const { optimistic } = setup();
    const input = textbox() as HTMLTextAreaElement;
    const options = screen.getByRole("button", { name: "Options" });
    await user.click(input);
    await user.type(input, "Selected");
    expect(screen.queryByRole("toolbar", { name: "Text formatting" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Poll" })).toBeNull();
    input.setSelectionRange(0, 8);
    await user.click(options);
    expect(await screen.findByRole("menuitem", { name: "Attach a file" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Poll" })).toBeVisible();
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Text formatting" }));
    const toolbar = await screen.findByRole("toolbar", { name: "Text formatting" });
    await user.click(within(toolbar).getByRole("button", { name: "Bold" }));
    expect(input).toHaveValue("**Selected**");
    expect(stored()?.text).toBe("**Selected**");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("toolbar", { name: "Text formatting" })).toBeNull();
    expect(input).toHaveFocus();
    expect(optimistic).not.toHaveBeenCalled();
  });

  it("transfers focus to the selected poll after the tool menu closes and restores its launcher", async () => {
    const user = userEvent.setup();
    setup();
    edit("Keep the draft");
    const options = screen.getByRole("button", { name: "Options" });
    for (const mode of ["pointer", "keyboard"] as const) {
      if (mode === "pointer") await user.click(options);
      else {
        options.focus();
        await user.keyboard("{Enter}");
      }
      const poll = await screen.findByRole("menuitem", { name: "Poll" });
      if (mode === "pointer") await user.click(poll);
      else {
        poll.focus();
        await user.keyboard("{Enter}");
      }
      const question = await screen.findByRole("textbox", { name: "Poll question" });
      await waitFor(() => expect(question).toHaveFocus());
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(options).toHaveFocus());
      expect(screen.queryByRole("dialog", { name: "Poll" })).not.toBeInTheDocument();
      expect(textbox()).toHaveValue("Keep the draft");
    }
  });

  it("keeps native attachments reachable and hides unsupported mini-chat actions", async () => {
    const user = userEvent.setup();
    setup({ compact: true });
    const picker = screen.getByLabelText("Attach a file", { selector: "input" });
    const click = vi.spyOn(picker, "click").mockImplementation(() => undefined);
    await user.click(screen.getByRole("button", { name: "Options" }));
    expect(await screen.findByRole("menuitemcheckbox", { name: "Text formatting" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Poll" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Schedule sending" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Attach a file" }));
    expect(click).toHaveBeenCalledTimes(1);
    attach("meeting-notes.txt");
    expect(screen.getByText("meeting-notes.txt")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove attachment" }));
    expect(screen.queryByText("meeting-notes.txt")).toBeNull();
  });

  it("shows active send options outside the menu and preserves their exact send values", async () => {
    const user = userEvent.setup();
    const { optimistic } = setup();
    const options = screen.getByRole("button", { name: "Options" });
    await user.click(options);
    await user.click(await screen.findByRole("menuitem", { name: "Schedule sending" }));
    const schedule = await screen.findByRole("dialog", { name: "Schedule sending" });
    const date = schedule.querySelector("input[type=datetime-local]")!;
    // A real future wall-clock date, independent of today's calendar.
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const localFuture = new Date(future.getTime() - future.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    fireEvent.change(date, { target: { value: localFuture } });
    expect(screen.getByRole("button", { name: /^Scheduled for / })).toBeVisible();
    await user.keyboard("{Escape}");
    await user.click(options);
    await user.click(await screen.findByRole("menuitem", { name: "Disappearing messages" }));
    const disappear = await screen.findByRole("dialog", { name: "Disappearing messages" });
    await user.click(within(disappear).getByRole("button", { name: "After 1 hour" }));
    expect(screen.getByRole("button", { name: "Disappearing messages: After 1 hour" })).toBeVisible();
    await user.keyboard("{Escape}");
    edit("scheduled and temporary");
    enter();
    expect(optimistic.mock.calls[0]?.[0].payload).toMatchObject({
      conversationId: "sample", content: "scheduled and temporary",
      scheduledAt: new Date(localFuture).toISOString(), disappearingSeconds: 3600,
    });
  });

  it("accepts native emoji input without sending on IME confirmation or changing the payload", async () => {
    const { optimistic } = setup();
    const text = textbox();
    const content = "Hi 👋🏾";
    fireEvent.input(text, { inputType: "insertText", data: content, target: { value: content } });
    expect(text).toHaveValue(content);
    expect(stored()?.text).toBe(content);
    fireEvent.keyDown(text, { key: "Enter", isComposing: true });
    fireEvent.keyDown(text, { key: "Enter", keyCode: 229 });
    expect(optimistic).not.toHaveBeenCalled();
    enter();
    expect(optimistic).toHaveBeenCalledOnce();
    expect(optimistic.mock.calls[0]?.[0].payload).toEqual({ conversationId: "sample", content, clientMessageId: expect.any(String) });
    await waitFor(() => expect(text).toHaveValue(""));
    expect(stored()).toBeNull();
  });

  it("hands a plain message to the thread immediately and retries a lost reply with the same receipt", async () => {
    const send = Promise.withResolvers<void>();
    const { optimistic, failed, network } = setup({ send: send.promise });
    edit("one message");
    const revision = stored().revision;
    enter(); enter();
    expect(optimistic).toHaveBeenCalledTimes(1);
    expect(textbox()).toHaveValue("");
    expect(stored()).toEqual({ text: "one message", revision });
    expect(optimistic.mock.calls[0]?.[0].clientMessageId).toBe(revision);
    await waitFor(() => expect(network.mock.calls.some(([url]) => url.includes("chat.sendMessage"))).toBe(true));
    send.reject(new Error("lost acknowledgement"));
    await waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(textbox()).toHaveValue("one message");
    enter();
    expect(optimistic.mock.calls[1]?.[0].clientMessageId).toBe(revision);
    await waitFor(() => expect(failed).toHaveBeenCalledTimes(2));
  });

  it("does not restore a failed earlier send over an intentional edit or clear", async () => {
    const send = Promise.withResolvers<void>();
    const { failed, network } = setup({ send: send.promise });
    edit("one message"); enter();
    edit("new text"); edit("");
    await waitFor(() => expect(network.mock.calls.some(([url]) => url.includes("chat.sendMessage"))).toBe(true));
    send.reject(new Error("request rejected"));
    await waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(textbox()).toHaveValue("");
    expect(stored()).toBeNull();
  });

  it("restores only the account and thread's own text, not files, undo history or unowned drafts", () => {
    localStorage.setItem("incommon:draft:chat:sample", "unowned");
    const { switchTo } = setup();
    expect(textbox()).toHaveValue("");
    edit("first");
    edit("second");
    attach("secret.txt");
    const snapshot = stored();
    expect(snapshot).toEqual({ text: "second", revision: expect.any(String) });
    switchTo("bob");
    expect(textbox()).toHaveValue("");
    expect(screen.queryByText("secret.txt")).toBeNull();
    fireEvent.keyDown(textbox(), { key: "z", ctrlKey: true });
    expect(textbox()).toHaveValue("");
    edit("other account");
    switchTo("alice", "another");
    expect(textbox()).toHaveValue("");
    edit("other conversation");
    switchTo("");
    expect(screen.queryByRole("textbox")).toBeNull();
    switchTo("alice");
    expect(textbox()).toHaveValue("second");
    expect(stored()).toEqual(snapshot);
    expect(screen.queryByText("secret.txt")).toBeNull();
    switchTo("bob");
    expect(textbox()).toHaveValue("other account");
    switchTo("alice", "another");
    expect(textbox()).toHaveValue("other conversation");
    edit("");
    expect(localStorage.getItem(chatDraftKey("alice", "another"))).toBeNull();
  });

  it("does not erase retyped text or a new file when a late acknowledgement arrives", async () => {
    const send = Promise.withResolvers<void>();
    const { client } = setup({ send: send.promise });
    edit("again");
    enter();
    edit("different");
    edit("again");
    attach("new.txt");
    const next = stored();
    send.resolve();
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(textbox()).toHaveValue("again");
    expect(stored()).toEqual(next);
    expect(screen.getByText("new.txt")).toBeVisible();
  });

  it("settles only the matching restored revision when a send resolves after navigation", async () => {
    const send = Promise.withResolvers<void>();
    const { switchTo } = setup({ send: send.promise });
    edit("submitted");
    enter();
    switchTo("bob");
    edit("submitted");
    switchTo("alice");
    expect(textbox()).toHaveValue("submitted");
    send.resolve();
    await waitFor(() => expect(textbox()).toHaveValue(""));
    expect(stored()).toBeNull();
    switchTo("bob");
    expect(textbox()).toHaveValue("submitted");
  });

  it("retains a failed draft until the failed row is confirmed on retry", async () => {
    const send = Promise.withResolvers<void>();
    const { optimistic, failed, network, switchTo } = setup({ send: send.promise });
    edit("recover");
    enter();
    await waitFor(() => expect(network.mock.calls.some(([url]) => url.includes("chat.sendMessage"))).toBe(true));
    send.reject(new Error("offline"));
    await waitFor(() => expect(failed).toHaveBeenCalledOnce());
    switchTo("bob");
    switchTo("alice");
    expect(textbox()).toHaveValue("recover");
    act(() => optimistic.mock.calls[0]?.[0].onConfirmed());
    expect(textbox()).toHaveValue("");
    expect(stored()).toBeNull();
  });

  it("does not queue offline sends to resume under a different account", async () => {
    const { network, failed, switchTo } = setup();
    network.mockImplementation(async () => { throw new Error("offline"); });
    onlineManager.setOnline(false);
    try {
      edit("offline draft");
      enter();
      await waitFor(() => expect(failed).toHaveBeenCalledOnce());
      expect(stored()?.text).toBe("offline draft");
      switchTo("bob");
      expect(textbox()).toHaveValue("");
    } finally {
      onlineManager.setOnline(true);
    }
    expect(network.mock.calls.filter(([url]) => url.includes("chat.sendMessage"))).toHaveLength(1);
  });

  it("does not send an uploaded attachment from a composer that has already left the screen", async () => {
    const upload = Promise.withResolvers<void>();
    const { optimistic, network, switchTo } = setup({ upload: upload.promise });
    edit("attached");
    attach("first.txt");
    enter();
    await waitFor(() => expect(network).toHaveBeenCalledWith("https://upload.example.test/", expect.anything()));
    switchTo("bob");
    await act(async () => upload.resolve());
    expect(optimistic).not.toHaveBeenCalled();
    expect(textbox()).toHaveValue("");
    switchTo("alice");
    expect(textbox()).toHaveValue("attached");
    expect(screen.queryByText("first.txt")).toBeNull();
  });

  it("rejects malformed storage, reports a failed save and still allows sending", async () => {
    localStorage.setItem(key, "bad record");
    setup();
    expect(textbox()).toHaveValue("");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    edit("unsaved");
    expect(screen.getByText("Draft not saved on this device")).toBeVisible();
    expect(textbox()).toHaveValue("unsaved");
    enter();
    await waitFor(() => expect(textbox()).toHaveValue(""));
  });
});
