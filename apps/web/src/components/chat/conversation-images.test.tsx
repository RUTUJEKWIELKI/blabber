import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCachedViewer } from "@/lib/viewer-cache";
import { ConversationImageSettings } from "./conversation-image-settings";
import { canReadConversationImages, useConversationImages } from "./conversation-images";
import type { ConversationDetail } from "./chat-api";

const conversation: ConversationDetail = {
  id: "room", type: "group", name: "Saturday Walk", imageUrl: null, isPublic: false,
  unreadCount: 0, lastMessage: null, lastMessageAt: null, myRole: "owner", myStatus: "active", participants: [],
};

function mount(overrides: Partial<ConversationDetail> = {}, settings = true) {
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
    const images = useConversationImages("reader", data.id, active && canReadConversationImages(data));
    return <><button type="button" onClick={() => setActive(false)}>Revoke membership</button>
      {images.banner && <img alt="Banner preview" src={images.banner} />}
      {settings && <ConversationImageSettings viewerId="reader" conversation={data} images={images} />}</>;
  }
  const mounted = render(<QueryClientProvider client={cache}><Fixture /></QueryClientProvider>);
  return { ...mounted, cache, reads, writes, requested, allocate, release, user: userEvent.setup({ applyAccept: false }) };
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
    const photo = new File(["sample"], "sample.png", { type: "image/png" });
    await user.upload(input, photo);
    await waitFor(() => expect(writes).toEqual([{ viewerId: "reader", conversationId: "room", kind: "avatar", image: { mime: "image/png", base64: btoa("sample") } }]));
  });

  it("gives active ordinary members a preview, but no editor", async () => {
    mount({ myRole: "member" });
    expect(await screen.findByAltText("Banner preview")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Conversation images" })).toBeNull();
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
