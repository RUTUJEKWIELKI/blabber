import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { chatDraftKey } from "@/lib/chat-ui";
import { I18nProvider } from "@/lib/i18n";
import { ChatComposer } from "./composer";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("chat composer", () => {
  it("accepts native emoji input without sending on IME confirmation or changing the payload", async () => {
    localStorage.setItem("incommon:language", "en");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Typing and sending may share one tRPC batch.
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const calls = decodeURIComponent(new URL(url).pathname).split(",");
      return Response.json(calls.map(() => ({ result: { data: {} } })));
    }));
    const optimistic = vi.fn();
    render(
      <QueryClientProvider client={client}>
        <I18nProvider>
          <ChatComposer conversationId="sample" onOptimistic={optimistic} />
        </I18nProvider>
      </QueryClientProvider>,
    );
    const text = screen.getByRole("textbox", { name: "Write a message…" });
    const content = "Hi 👋🏾";
    fireEvent.input(text, { inputType: "insertText", data: content, target: { value: content } });
    expect(text).toHaveValue(content);
    expect(localStorage.getItem(chatDraftKey("sample"))).toBe(content);
    fireEvent.keyDown(text, { key: "Enter", isComposing: true });
    fireEvent.keyDown(text, { key: "Enter", keyCode: 229 });
    expect(optimistic).not.toHaveBeenCalled();
    fireEvent.keyDown(text, { key: "Enter" });
    expect(optimistic).toHaveBeenCalledOnce();
    expect(optimistic.mock.calls[0]?.[0]).toMatchObject({ content, payload: { content } });
    await waitFor(() => expect(text).toHaveValue(""));
    expect(localStorage.getItem(chatDraftKey("sample"))).toBeNull();
  });
});
