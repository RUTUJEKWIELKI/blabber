import React, { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCachedViewer } from "@/lib/viewer-cache";
import { ConversationImageSettings } from "./conversation-image-settings";
import { ConversationList } from "./conversation-list";
import { ConversationListAvatar } from "./conversation-list-avatar";
import { canReadConversationImages, useConversationImages } from "./conversation-images";
import type { ConversationDetail } from "./chat-api";

const events = vi.hoisted(() => ({ send: (_event: unknown) => {} }));
vi.mock("./chat-api", async (original) => ({
  ...await original<typeof import("./chat-api")>(),
  useChatEvents: (handler: typeof events.send) => { events.send = handler; },
  useRealtimeConnected: () => true,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...await original<typeof import("@tanstack/react-router")>(),
  Link: ({ children, className }: { children: React.ReactNode; className?: string }) =>
    <a href="/mock" className={className}>{children}</a>,
  useNavigate: () => vi.fn(),
}));

const conversation: ConversationDetail = {
  id: "room", type: "group", name: "Saturday Walk", imageUrl: null, isPublic: false,
  unreadCount: 0, lastMessage: null, lastMessageAt: null, myRole: "owner", myStatus: "active", participants: [],
};

function mount(overrides: Partial<ConversationDetail> = {}, settings = true, sidebar = false, list = false) {
  localStorage.setItem("incommon:language", "en");
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let files = { avatar: btoa("fixture avatar"), banner: btoa("fixture banner") } as Record<string, string | null>;
  const writes: unknown[] = [];
  const reads: unknown[] = [];
  const requested: unknown[] = [];
  const release = vi.fn();
  const allocate = vi.fn(() => `blob:http://localhost/image-${allocate.mock.calls.length}`);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: allocate, revokeObjectURL: release }));
  vi.stubGlobal("fetch", async (target: string, opts: RequestInit) => {
    const request = new URL(target, window.location.origin);
    const inputs = JSON.parse(String(opts.body || request.searchParams.get("input") || "{}"));
    const responses = request.pathname.split("/").at(-1)!.split(",").map((method, index) => {
      const input = inputs[index];
      requested.push(method);
      if (method === "chat.readConversationImages") {
        expect(opts.method).toBe("POST");
        expect(request.searchParams.get("input")).toBeNull();
        reads.push(input);
        return { result: { data: { ...files } } };
      }
      if (method === "chat.listConversations") {
        return { result: { data: { items: [{ ...conversation, ...overrides }] } } };
      }
      if (method === "chat.setConversationImage") {
        writes.push(input);
        files = { ...files, [input.kind]: input.image?.base64 ?? null };
        return { result: { data: { ok: true } } };
      }
      return { result: { data: [] } };
    });
    return Response.json(responses);
  });
  const data = { ...conversation, ...overrides };
  function Fixture() {
    const [active, setActive] = useState(true);
    const images = useConversationImages("reader", data.id, (settings || !sidebar) && active && canReadConversationImages(data));
    return <><button type="button" onClick={() => setActive(false)}>Revoke membership</button>
      {sidebar && <div data-testid="sidebar-row"><ConversationListAvatar conversation={active ? data : { ...data, myStatus: "removed" }}
        viewerId="reader" name={data.name ?? "Room"} /></div>}
      {images.banner && <img alt="Banner preview" src={images.banner} />}
      {settings && <ConversationImageSettings viewerId="reader" conversation={data} images={images} />}
      {list && <ConversationList myId="reader" />}</>;
  }
  const mounted = render(<QueryClientProvider client={cache}><Fixture /></QueryClientProvider>);
  return { ...mounted, cache, reads, writes, requested, allocate, release,
    setFiles: (next: Record<string, string | null>) => { files = { ...files, ...next }; },
    user: userEvent.setup({ applyAccept: false }) };
}
function observeSidebar() {
  let callback: IntersectionObserverCallback | undefined;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(change: IntersectionObserverCallback) { callback = change; }
    observe = observe;
    disconnect = disconnect;
  });
  return { observe, disconnect, show: (isIntersecting: boolean) => act(() => {
    if (!callback) throw new Error("Missing intersection observer");
    callback([{ isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver);
  }) };
}

afterEach(() => vi.unstubAllGlobals());

describe("private conversation images", () => {
  it("loads one private image response and revokes both blobs when access is lost", async () => {
    const { user, reads, release } = mount({}, false);
    const banner = await screen.findByAltText("Banner preview");
    expect(banner.getAttribute("src")).toMatch(/^blob:/);
    expect(reads).toEqual([{ viewerId: "reader", conversationId: "room" }]);
    await user.click(screen.getByRole("button", { name: "Revoke membership" }));
    expect(screen.queryByAltText("Banner preview")).toBeNull();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("withdraws already-rendered media immediately when the account changes", async () => {
    const { cache, release } = mount({}, false);
    await screen.findByAltText("Banner preview");
    await act(async () => { setCachedViewer(cache, "reader"); setCachedViewer(cache, "different-viewer"); });
    expect(screen.queryByAltText("Banner preview")).toBeNull();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("only requests a private channel avatar when the sidebar row is visible and revokes it on account change", async () => {
    const observer = observeSidebar();
    const { reads, allocate, release, cache } = mount({ type: "channel" }, false, true);
    const row = screen.getByTestId("sidebar-row");
    expect(observer.observe).toHaveBeenCalledTimes(1);
    expect(reads).toEqual([]);
    expect(row).toHaveTextContent("SW");
    observer.show(true);
    await waitFor(() => expect(row.querySelector("img")).toHaveAttribute("src", "blob:http://localhost/image-1"));
    expect(reads).toEqual([{ viewerId: "reader", conversationId: "room", avatarOnly: true }]);
    // Never allocate a banner blob for a list row, even with a full older response.
    expect(allocate).toHaveBeenCalledTimes(1);
    await act(async () => { setCachedViewer(cache, "different-viewer"); });
    expect(row.querySelector("img")).toBeNull();
    expect(release).toHaveBeenCalledWith("blob:http://localhost/image-1");
    expect(row).toHaveTextContent("SW");
  });

  it("keeps a legacy DM image without requesting private conversation artwork", () => {
    const observer = observeSidebar();
    const { reads } = mount({ type: "dm", imageUrl: null, participants: [
      { id: "reader", name: "Reader", username: null, image: null },
      { id: "other", name: "Other", username: null, image: "/other.png" },
    ] }, false, true);
    expect(screen.getByTestId("sidebar-row").querySelector("img")).toHaveAttribute("src", "/other.png");
    expect(observer.observe).not.toHaveBeenCalled();
    expect(reads).toEqual([]);
  });

  it("refreshes the left avatar when an owner removes the private conversation photo", async () => {
    const observer = observeSidebar();
    const { reads, user } = mount({}, true, true);
    observer.show(true);
    const row = screen.getByTestId("sidebar-row");
    await waitFor(() => expect(row.querySelector("img")).toBeInTheDocument());
    const photo = await screen.findByRole("region", { name: "Conversation photo" });
    await user.click(within(photo).getByRole("button", { name: "Remove image" }));
    await waitFor(() => expect(row.querySelector("img")).toBeNull());
    expect(reads.filter((input) => (input as { avatarOnly?: boolean }).avatarOnly)).toHaveLength(2);
  });

  it("lets channel admins clear a cover without sending any image or URL fields", async () => {
    const { user, writes } = mount({ type: "channel", myRole: "admin" });
    const cover = await screen.findByRole("region", { name: "Channel cover" });
    await user.click(within(cover).getByRole("button", { name: "Remove image" }));
    await waitFor(() => expect(writes).toEqual([{ viewerId: "reader", conversationId: "room", kind: "banner", image: null }]));
    await waitFor(() => expect(screen.queryByAltText("Banner preview")).toBeNull());
  });

  it("rejects unsupported SVG locally and sends a valid photo as scoped bytes", async () => {
    const { user, writes } = mount();
    await screen.findAllByRole("button", { name: "Upload image" });
    const input = screen.getByLabelText("Conversation photo", { selector: "input" }) as HTMLInputElement;
    await user.upload(input, new File(["sample"], "sample.svg", { type: "image/svg+xml" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Use a JPEG, PNG or WebP image.");
    expect(writes).toEqual([]);
    // jsdom does not decode blob URLs. Exercise the explicit original-file
    // path with real PNG bytes and a browser unable to display the preview.
    vi.stubGlobal("Image", class {
      onerror: (() => void) | null = null;
      set src(_url: string) { queueMicrotask(() => this.onerror?.()); }
    });
    const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQyHIEAAFhAMRvN5CWAAAAAElFTkSuQmCC";
    const photo = new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], "photo.png", { type: "image/png" });
    await user.upload(input, photo);
    expect(writes).toEqual([]);
    await user.click(await screen.findByRole("button", { name: "Use original" }));
    await waitFor(() => expect(writes).toEqual([{ viewerId: "reader", conversationId: "room", kind: "avatar", image: { mime: "image/png", base64 } }]));
  });

  it("gives active ordinary members a preview, but no editor", async () => {
    mount({ myRole: "member" });
    expect(await screen.findByAltText("Banner preview")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Conversation images" })).toBeNull();
  });

  it("keeps the sidebar avatar cached across scroll hide/show without re-reading", async () => {
    const observer = observeSidebar();
    const { reads, release } = mount({ type: "channel" }, false, true);
    const row = screen.getByTestId("sidebar-row");
    observer.show(true);
    await waitFor(() => expect(row.querySelector("img")).toHaveAttribute("src", "blob:http://localhost/image-1"));
    expect(reads).toHaveLength(1);
    observer.show(false);
    await waitFor(() => expect(row.querySelector("img")).toBeNull());
    expect(release).toHaveBeenCalledWith("blob:http://localhost/image-1");
    observer.show(true);
    await waitFor(() => expect(row.querySelector("img")).not.toBeNull());
    // Scrolling back must not spend another read from the shared budget.
    expect(reads).toHaveLength(1);
    observer.show(false);
    observer.show(true);
    await waitFor(() => expect(row.querySelector("img")).not.toBeNull());
    expect(reads).toHaveLength(1);
  });

  it("refreshes the sidebar avatar when another admin edits it (conversation event)", async () => {
    const observer = observeSidebar();
    const { reads, requested, setFiles } = mount({}, false, false, true);
    const row = (await screen.findByText("Saturday Walk")).closest("li")!;
    observer.show(true);
    await waitFor(() => expect(row.querySelector("img")).not.toBeNull());
    const avatarReads = () => reads.filter((input) => (input as { avatarOnly?: boolean }).avatarOnly);
    expect(avatarReads()).toHaveLength(1);
    // An event for another conversation must not re-read this avatar.
    act(() => events.send({ type: "conversation", conversationId: "elsewhere", userId: "other-admin" }));
    await act(async () => {});
    expect(avatarReads()).toHaveLength(1);
    // Another admin removes the avatar: the row falls back to initials.
    setFiles({ avatar: null });
    const listReadsBefore = requested.filter((method) => method === "chat.listConversations").length;
    act(() => events.send({ type: "conversation", conversationId: "room", userId: "other-admin" }));
    await waitFor(() => expect(row.querySelector("img")).toBeNull());
    expect(avatarReads()).toHaveLength(2);
    expect(requested.filter((method) => method === "chat.listConversations").length)
      .toBeGreaterThan(listReadsBefore);
  });

  it.each([
    { type: "dm" as const },
    { type: "group" as const, myStatus: "pending", isPublic: true },
    { type: "channel" as const, myStatus: "removed", isPublic: true },
  ])("does not request images for %o", async (overrides) => {
    const { reads } = mount(overrides);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Revoke membership" })); });
    expect(reads).toEqual([]);
    expect(screen.queryByRole("region", { name: "Conversation images" })).toBeNull();
  });
});
