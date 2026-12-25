import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Person, SocialStory } from "@/components/social/types";
import { setCachedViewer } from "@/lib/viewer-cache";
import { SUPPORTED_LANGUAGES } from "@/lib/preferences";
import { storyMessageEntryCopy } from "@/lib/i18n/story-message-entry";
import { nativeRequiredCreationInput } from "@/lib/e2ee/private-entry";
import { trpc } from "@/utils/trpc";

import { StoriesBar } from "./stories-bar";

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  useNavigate: () => navigate,
}));
vi.mock("@/components/social/story-editor", () => ({
  StoryEditorDialog: ({ open }: { open: boolean }) => open ? <div role="dialog" aria-label="Add story" /> : null,
}));
vi.mock("@/components/post-extras", () => ({
  SimpleDialog: ({ open, title }: { open: boolean; title: string }) => open ? <div role="dialog" aria-label={title} /> : null,
}));

type Group = { user: Person; stories: SocialStory[] };

function story(userId: string, id: string, extra: Partial<SocialStory> = {}): SocialStory {
  return {
    id, userId, mediaUrl: null, text: id, background: "green", createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86400000).toISOString(), seen: true, mine: false, audience: "everyone",
    customAudience: [], archived: false, highlightId: null, mediaType: "text", elements: [], coAuthors: [],
    myCoAuthorStatus: null, ...extra,
  };
}

function group(name: string, ...stories: SocialStory[]): Group {
  return { user: { id: name, name, username: name, image: null }, stories };
}

function setup(initial: Group[], transport = "native-required", waitForDm?: Promise<void>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  setCachedViewer(client, "reader");
  let groups = initial;
  const key = trpc.social.listStories2.queryKey();
  client.setQueryData(key, { items: groups });
  client.setQueryData(trpc.social.coAuthorInvites.queryKey(), { items: [] });
  const writes: Array<{ name: string; input: unknown }> = [];
  const reads: string[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const names = new URL(input).pathname.split("/").at(-1)!.split(",");
    const inputs = init?.body ? JSON.parse(String(init.body)) : {};
    const results = names.map((name, index) => {
      if (init?.method === "POST") writes.push({ name, input: inputs[index] });
      else reads.push(name);
      return {
        result: { data: name === "social.listStories2" ? { items: groups }
          : name === "social.friendsOverview" ? { friends: [{ user: { id: "friend-7", name: "Jules" } }] }
          : name === "chat.createDm" ? { conversationId: "dm-" + inputs[index]?.userId, transport, requestPending: false }
          : { items: [] } },
      };
    });
    if (names.includes("chat.createDm") && waitForDm) await waitForDm;
    return Response.json(results);
  });
  render(<QueryClientProvider client={client}><StoriesBar currentUser={{ id: "reader", name: "Reader" }} /></QueryClientProvider>);
  return { client, writes, reads, refresh: async (data: Group[]) => {
    groups = data;
    await act(async () => {
      client.setQueryData(key, { items: groups });
      // React Query batches external-store notifications into a scheduled turn.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  } };
}

function open(name: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^View ${name}'s story`) }));
  return screen.getByRole("dialog");
}
function read() { return within(screen.getByRole("dialog")); }
function next() { fireEvent.click(read().getByRole("button", { name: "Next story" })); }
function previous() { fireEvent.click(read().getByRole("button", { name: "Previous story" })); }
function privateWrites(writes: Array<{ name: string; input: unknown }>) {
  // The viewed receipt may race navigation; only its story ID is public
  // metadata. Keep it separate from the exact message-related request list.
  for (const receipt of writes.filter((item) => item.name === "extras.viewStory")) {
    expect(receipt.input).toEqual({ storyId: expect.any(String) });
  }
  return writes.filter((item) => item.name !== "extras.viewStory");
}
const dmRequest = (userId: string) => ({ name: "chat.createDm", input: { userId, ...nativeRequiredCreationInput() } });
function touch(x: number, y: number, id = 1) { return { identifier: id, clientX: x, clientY: y }; }
function swipe(area: Element, from: ReturnType<typeof touch>, to: ReturnType<typeof touch>) {
  fireEvent.touchStart(area, { touches: [from] });
  fireEvent.touchMove(area, { touches: [to] });
  fireEvent.touchEnd(area, { changedTouches: [to], touches: [] });
}

beforeEach(() => { localStorage.clear(); localStorage.setItem("incommon:language", "en"); navigate.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("Stories viewer", () => {
  it("keeps add, archive, and the active own story as separate controls", async () => {
    const { refresh } = setup([]);
    expect(screen.queryByRole("button", { name: "View Reader's story" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Add story" })).toHaveLength(1);
    await refresh([group("reader", story("reader", "Own active story", { mine: true }))]);
    const add = screen.getByRole("button", { name: "Add story" });
    const archive = screen.getByRole("button", { name: "Archive" });
    const own = screen.getByRole("button", { name: "View Reader's story" });
    expect(own).not.toContainElement(add);
    expect(own).not.toContainElement(archive);
    expect(own.closest("li")).not.toBe(add.closest("li"));
    fireEvent.click(own);
    expect(read().getByText("Own active story")).toBeVisible();
    fireEvent.click(read().getByRole("button", { name: "Close dialog" }));
    fireEvent.click(add);
    fireEvent.click(archive);
    expect(screen.getByRole("dialog", { name: "Add story" })).toBeVisible();
    expect(screen.getByRole("dialog", { name: "Archive" })).toBeVisible();
  });

  it("opens on the first unread story and traverses both directions without changing author when the server reorders groups", async () => {
    const first = group("Ari", story("Ari", "one"), story("Ari", "two", { seen: false }));
    const second = group("Max", story("Max", "three"), story("Max", "four"));
    const { refresh } = setup([first, second]);
    open("Ari");
    expect(read().getByText("two")).toBeVisible();
    await refresh([second, group("Ari", story("Ari", "one"), story("Ari", "two"))]);
    expect(read().getByText("two")).toBeVisible();
    next(); expect(read().getByText("three")).toBeVisible();
    previous(); expect(read().getByText("two")).toBeVisible();
    previous(); expect(read().getByRole("button", { name: "Previous story" })).toBeDisabled();
  });

  // The policy is deliberately unknown in every case: the viewer doesn't
  // query it. Even a disabled policy is not proof of an ordinary legacy DM.
  it.each(["native-required", "native-policy-required", "native", "matrix", "legacy"])("opens the canonical %s conversation using only contact metadata", async (transport) => {
    const { writes, reads } = setup([group("Ari", story("Ari", "one")), group("Max", story("Max", "two"))], transport);
    open("Ari");
    expect(read().queryByRole("textbox")).toBeNull();
    expect(read().queryByRole("button", { name: /react with/i })).toBeNull();
    next();
    previous();
    expect(read().getByText(/Nothing is sent from here/)).toBeVisible();
    expect(privateWrites(writes)).toEqual([]);
    fireEvent.click(read().getByRole("button", { name: "Reply or react in Messages" }));
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/messages/$conversationId", params: { conversationId: "dm-Ari" } }));
    expect(privateWrites(writes)).toEqual([dmRequest("Ari")]);
    expect(reads).not.toContain("chat.nativeEncryptionPolicyStatus");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not navigate on a delayed opening response after selecting another story", async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    const { writes } = setup([group("Ari", story("Ari", "one")), group("Max", story("Max", "two"))], "native-required", pending);
    open("Ari");
    fireEvent.click(read().getByRole("button", { name: "Reply or react in Messages" }));
    await vi.waitFor(() => expect(privateWrites(writes)).toEqual([dmRequest("Ari")]));
    next();
    await act(async () => { resolve(); await new Promise((done) => setTimeout(done, 10)); });
    expect(navigate).not.toHaveBeenCalled();
    expect(read().getByText("two")).toBeVisible();
    fireEvent.click(read().getByRole("button", { name: "Reply or react in Messages" }));
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/messages/$conversationId", params: { conversationId: "dm-Max" } }));
  });

  it("prevents a delayed previous-owner opening response from navigating after an account switch", async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    const { client, writes } = setup([group("Ari", story("Ari", "one"))], "native-required", pending);
    open("Ari");
    fireEvent.click(read().getByRole("button", { name: "Reply or react in Messages" }));
    await vi.waitFor(() => expect(privateWrites(writes)).toHaveLength(1));
    act(() => setCachedViewer(client, "other-account"));
    await act(async () => { resolve(); await new Promise((done) => setTimeout(done, 10)); });
    expect(navigate).not.toHaveBeenCalled();
    expect(privateWrites(writes)).toEqual([dmRequest("Ari")]);
  });

  it("provides both new strings in every supported language", () => {
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for (const language of SUPPORTED_LANGUAGES) {
      const { button, hint } = storyMessageEntryCopy(language);
      expect(button.length).toBeGreaterThan(0);
      expect(hint.length).toBeGreaterThan(0);
    }
  });

  it("skips removed or expired stories and closes if the active story disappears", async () => {
    const first = group("Ari", story("Ari", "one"), story("Ari", "two"), story("Ari", "three"));
    const { refresh } = setup([first]);
    open("Ari");
    await refresh([group("Ari", first.stories[0]!, first.stories[2]!)]);
    next(); expect(read().getByText("three")).toBeVisible();
    await refresh([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("navigates with deliberate horizontal swipes, not vertical scroll, multitouch, cancelled gestures, or a swipe past the last story", () => {
    setup([group("Ari", story("Ari", "one"), story("Ari", "two"))]);
    open("Ari");
    const first = read().getByText("one");
    swipe(first, touch(150, 100), touch(120, 100));
    swipe(first, touch(150, 100), touch(80, 190));
    fireEvent.touchStart(first, { touches: [touch(150, 100)] });
    fireEvent.touchMove(first, { touches: [touch(130, 100), touch(160, 100, 2)] });
    fireEvent.touchEnd(first, { touches: [], changedTouches: [touch(20, 100)] });
    fireEvent.touchStart(first, { touches: [touch(150, 100)] });
    fireEvent.touchCancel(first);
    fireEvent.touchEnd(first, { touches: [], changedTouches: [touch(20, 100)] });
    expect(read().getByText("one")).toBeVisible();
    swipe(first, touch(150, 100), touch(50, 105));
    const second = read().getByText("two");
    swipe(second, touch(150, 100), touch(50, 105));
    expect(read().getByRole("button", { name: "Close" })).toBeEnabled();
    swipe(second, touch(50, 100), touch(150, 100));
    expect(read().getByText("one")).toBeVisible();
  });

  it("does not navigate on a poll interaction, a video seek or modified arrow keys", () => {
    const poll = story("Ari", "first", { elements: [{ id: "poll", type: "poll", question: "Pick one", options: ["A", "B"], x: 50, y: 50 }] });
    const video = story("Ari", "second", { mediaUrl: "/test-video.webm", mediaType: "video" });
    setup([group("Ari", poll, video, story("Ari", "third"))]);
    const dialog = open("Ari");
    const option = read().getByRole("button", { name: "A" });
    swipe(option, touch(140, 50), touch(40, 50));
    fireEvent.keyDown(option, { key: "ArrowRight" });
    fireEvent.keyDown(dialog, { key: "ArrowRight", altKey: true });
    expect(read().getByText("first")).toBeVisible();
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    const media = dialog.querySelector("video")!;
    expect(media).toBeInTheDocument();
    fireEvent.keyDown(media, { key: "ArrowRight" });
    swipe(media, touch(140, 50), touch(40, 50));
    expect(dialog.querySelector("video")).toBe(media);
    next(); expect(read().getByText("third")).toBeVisible();
  });

  it("picks people before saving a custom audience and creates highlights in one call", async () => {
    const { writes } = setup([group("reader", story("reader", "Mine", { mine: true }))]);
    open("Reader");
    fireEvent.click(read().getByRole("combobox", { name: /Who can see this story/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Chosen people" }));
    // Nothing is saved yet, and Save stays disabled with nobody picked.
    expect(read().getByText(/Pick at least one person/)).toBeVisible();
    expect(read().getAllByRole("button", { name: "Save" })[0]).toBeDisabled();
    expect(writes.filter((write) => write.name === "social.setStoryAudience")).toEqual([]);
    fireEvent.click(await read().findByRole("checkbox", { name: "Jules" }));
    fireEvent.click(read().getAllByRole("button", { name: "Save" })[0]!);
    await vi.waitFor(() => expect(writes).toContainEqual({
      name: "social.setStoryAudience",
      input: { storyId: "Mine", audience: "custom", customAudienceIds: ["friend-7"] },
    }));

    fireEvent.change(read().getByPlaceholderText("Highlight name"), { target: { value: "Trip" } });
    fireEvent.click(read().getAllByRole("button", { name: "Save" }).at(-1)!);
    await vi.waitFor(() => expect(writes.filter((write) => write.name === "social.createHighlight"))
      .toEqual([{ name: "social.createHighlight", input: { title: "Trip", coverUrl: null, storyId: "Mine" } }]));
    expect(writes.filter((write) => write.name === "social.addStoryToHighlight")).toEqual([]);
  });
});
