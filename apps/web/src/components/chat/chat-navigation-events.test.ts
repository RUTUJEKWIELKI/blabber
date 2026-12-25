import { afterEach, describe, expect, it, vi } from "vitest";

import { setCachedViewer } from "@/lib/viewer-cache";
import { queryClient } from "@/utils/trpc";

import { MINI_CHAT_EVENT, START_CALL_EVENT, openMiniChat, startCall } from "./chat-api";

afterEach(() => {
  setCachedViewer(queryClient, null);
  vi.restoreAllMocks();
});

describe("chat launch commands", () => {
  it("only sends commands from the verified viewer and always includes that owner", () => {
    const dispatch = vi.spyOn(window, "dispatchEvent");
    const launch = (ownerId: string | undefined) => {
      openMiniChat("chat", ownerId);
      startCall("chat", "audio", "Private call", ownerId);
    };
    setCachedViewer(queryClient, "old");
    launch("old");
    setCachedViewer(queryClient, "new");
    launch("old");
    launch(undefined);
    launch("new");
    setCachedViewer(queryClient, null);
    launch("new");
    const events = dispatch.mock.calls.map(([event]) => event as CustomEvent)
      .filter(event => event.type === MINI_CHAT_EVENT || event.type === START_CALL_EVENT);
    expect(events.map(event => [event.type, event.detail.ownerId, event.detail.conversationId])).toEqual([
      [MINI_CHAT_EVENT, "old", "chat"], [START_CALL_EVENT, "old", "chat"],
      [MINI_CHAT_EVENT, "new", "chat"], [START_CALL_EVENT, "new", "chat"],
    ]);
  });
});
