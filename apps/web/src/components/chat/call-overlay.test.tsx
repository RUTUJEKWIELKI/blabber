import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { CallHost } from "./call-overlay";
import { START_CALL_EVENT, type ChatEvent } from "./chat-api";

const api = vi.hoisted(() => ({ send: vi.fn(), start: vi.fn(), ice: vi.fn(), listener: null as null | ((event: ChatEvent) => void) }));
vi.mock("./chat-api", () => ({
  chatClient: { signal: { mutate: api.send }, startCall: { mutate: api.start }, iceServers: { query: api.ice } },
  useChatEvents(callback: (event: ChatEvent) => void) { api.listener = callback; },
  START_CALL_EVENT: "test:start-call",
}));

afterEach(() => {
  vi.clearAllMocks(); vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("private call controls", () => {
  it("requests no media before answering and stops a late permission result after rejection", async () => {
    let finish!: (stream: MediaStream) => void;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(r => { finish = r; }));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    api.send.mockResolvedValue(undefined);
    render(<I18nProvider><CallHost myId="local" /></I18nProvider>);
    act(() => api.listener?.({ type:"incoming-call", callId:"call-1", conversationId:"chat", callerName:"River", kind:"video" } as ChatEvent));
    const accept = screen.getByRole("button", { name: "Answer" });
    expect(getUserMedia).not.toHaveBeenCalled();
    fireEvent.click(accept); expect(accept).toBeDisabled();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Reject call" }));
    const stop = vi.fn();
    await act(async () => finish({ getTracks: () => [{ stop }] } as unknown as MediaStream));
    expect(stop).toHaveBeenCalledOnce();
    expect(api.ice).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.send).toHaveBeenCalledWith({ callId:"call-1", type:"reject", payload:{} });
  });

  it("cancels a pending outgoing request without starting a call after unmount", async () => {
    let finish!: (stream: MediaStream) => void;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: () => new Promise<MediaStream>(r => { finish = r; }),
    } });
    const view = render(<I18nProvider><CallHost myId="local" /></I18nProvider>);
    act(() => window.dispatchEvent(new CustomEvent(START_CALL_EVENT, { detail: { conversationId:"dm", kind:"audio", name:"River" } })));
    expect(screen.getByRole("dialog")).toBeVisible();
    view.unmount(); const stop = vi.fn();
    finish({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
    expect(api.start).not.toHaveBeenCalled();
  });
});
