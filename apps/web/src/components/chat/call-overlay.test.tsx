import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cachedViewer, setCachedViewer } from "@/lib/viewer-cache";
import { I18nProvider } from "@/lib/i18n";
import { CallHost } from "./call-overlay";
import { START_CALL_EVENT, type ChatEvent } from "./chat-api";

const client = new QueryClient();
beforeEach(() => setCachedViewer(client, "local"));

const api = vi.hoisted(() => ({ send: vi.fn(), start: vi.fn(), ice: vi.fn(), listener: null as null | ((event: ChatEvent) => void) }));
vi.mock("./chat-api", () => ({
  chatClient: { signal: { mutate: api.send }, startCall: { mutate: api.start }, iceServers: { query: api.ice } },
  isCurrentChatViewer(id?: string) { return Boolean(id && id === cachedViewer(client)); },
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

  it("rejects missing and previous-owner commands without prompting for media", () => {
    const getUserMedia = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<I18nProvider><CallHost myId="local" /></I18nProvider>);
    for (const ownerId of [undefined, "someone-else"]) {
      act(() => window.dispatchEvent(new CustomEvent(START_CALL_EVENT, {
        detail: { ownerId, conversationId: "dm", kind: "audio", name: "River" },
      })));
    }
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(api.start).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stops a late microphone grant on account change even while the old host is still mounted", async () => {
    let finish!: (stream: MediaStream) => void;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(r => { finish = r; }));
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    render(<I18nProvider><CallHost myId="local" /></I18nProvider>);
    act(() => window.dispatchEvent(new CustomEvent(START_CALL_EVENT, {
      detail: { ownerId: "local", conversationId: "dm", kind: "audio", name: "River" },
    })));
    expect(getUserMedia).toHaveBeenCalledOnce();
    act(() => setCachedViewer(client, "new-owner"));
    const stop = vi.fn();
    await act(async () => finish({ getTracks: () => [{ stop }] } as unknown as MediaStream));
    expect(stop).toHaveBeenCalledOnce();
    expect(api.ice).not.toHaveBeenCalled();
    expect(api.start).not.toHaveBeenCalled();
    expect(api.send).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("immediately releases active tracks and ignores late call allocation across logout and relogin", async () => {
    const stop = vi.fn(), close = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop }] }),
    } });
    vi.stubGlobal("RTCPeerConnection", class {
      addTrack() {}
      close = close;
    });
    let allocate!: (result: { callId: string }) => void;
    api.ice.mockResolvedValue({ iceServers: [] });
    api.start.mockImplementationOnce(() => new Promise(resolve => { allocate = resolve; }));
    render(<I18nProvider><CallHost myId="local" /></I18nProvider>);
    act(() => window.dispatchEvent(new CustomEvent(START_CALL_EVENT, {
      detail: { ownerId: "local", conversationId: "dm", kind: "audio", name: "River" },
    })));
    await waitFor(() => expect(api.start).toHaveBeenCalledOnce());
    act(() => setCachedViewer(client, null));
    expect(close).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledOnce();
    act(() => setCachedViewer(client, "local"));
    await act(async () => allocate({ callId: "retired-call" }));
    expect(api.send).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("cancels a pending outgoing request without starting a call after unmount", async () => {
    let finish!: (stream: MediaStream) => void;
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: () => new Promise<MediaStream>(r => { finish = r; }),
    } });
    const view = render(<I18nProvider><CallHost myId="local" /></I18nProvider>);
    act(() => window.dispatchEvent(new CustomEvent(START_CALL_EVENT, { detail: { ownerId:"local", conversationId:"dm", kind:"audio", name:"River" } })));
    expect(screen.getByRole("dialog")).toBeVisible();
    view.unmount(); const stop = vi.fn();
    finish({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
    expect(api.start).not.toHaveBeenCalled();
  });
});
