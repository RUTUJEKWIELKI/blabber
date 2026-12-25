import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { draftStorageKey, readDraft, saveDraft } from "@/lib/drafts";
import { I18nProvider } from "@/lib/i18n";
import * as uploads from "@/lib/upload";
import { setCachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import { PostComposer } from "./post-composer";

const author = { id: "composer-user", name: "Alex" };
const button = (name: string) => screen.getByRole("button", { name });

function renderComposer(props: Partial<ComponentProps<typeof PostComposer>> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryDefaults(trpc.social.friendsOverview.queryKey(), {
    initialData: { lists: [] },
    staleTime: Infinity,
  });
  const result = render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <PostComposer currentUser={author} {...props} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { ...result, client, user: userEvent.setup() };
}

function success(data: unknown) {
  return Response.json([{ result: { data } }]);
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("fetch", vi.fn(async () => success({ lists: [] })));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("post composer", () => {

  it("opens the Home writing desk on the same textarea and keeps it open while focus moves", async () => {
    const { user } = renderComposer({ compactEntry: true });
    const text = screen.getByRole("textbox", { name: "Write a post" });
    expect(screen.queryByRole("group", { name: "Post type" })).toBeNull();
    expect(button("Options")).toBeEnabled();
    expect(button("Post")).toBeDisabled();
    await user.click(text);
    expect(screen.getByRole("textbox", { name: "Write a post" })).toBe(text);
    await user.click(button("Article"));
    expect(screen.getByRole("textbox", { name: "Article title" })).toBeVisible();
    await user.click(button("Single post"));
    expect(screen.getByRole("group", { name: "Post type" })).toBeVisible();
  });

  it("keeps the empty writing surface mounted while its formatting menu has focus", async () => {
    const { user, container } = renderComposer({ compactEntry: true });
    const text = screen.getByRole("textbox", { name: "Write a post" });
    await user.click(text);
    const toolbar = within(screen.getByRole("toolbar", { name: "Text formatting" }));
    expect(toolbar.getAllByRole("button")).toHaveLength(5);
    const more = toolbar.getByRole("button", { name: "More…" });
    await user.click(more);
    expect(await screen.findByRole("menuitem", { name: "Underline" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Write a post" })).toBe(text);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(more).toHaveFocus());
    expect(screen.getByRole("textbox", { name: "Write a post" })).toBe(text);
    expect(container.querySelector(".drafting-desk-sheet")).toContainElement(text);
  });

  it("dismisses extra formatting before leaving fullscreen", async () => {
    const { user } = renderComposer({ initialContent: "Keep the draft" });
    const text = screen.getByRole("textbox", { name: "Write a post" });
    const toolbar = within(screen.getByRole("toolbar", { name: "Text formatting" }));
    await user.click(toolbar.getByRole("button", { name: "Fullscreen editor" }));
    expect(toolbar.getByRole("button", { name: "Exit fullscreen editor" })).toBeVisible();
    const more = toolbar.getByRole("button", { name: "More…" });
    await user.click(more);
    expect(await screen.findByRole("menuitem", { name: "Quote" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(toolbar.getByRole("button", { name: "Exit fullscreen editor" })).toBeVisible();
    await waitFor(() => expect(more).toHaveFocus());
    await user.keyboard("{Escape}");
    expect(toolbar.getByRole("button", { name: "Fullscreen editor" })).toBeVisible();
    expect(text).toHaveValue("Keep the draft");
  });

  it("opens a restored private Home draft directly in the full desk", () => {
    saveDraft(localStorage, draftStorageKey(author.id), { content: "", options: { visibility: "onlyMe" } });
    renderComposer({ compactEntry: true });
    expect(button("Who can see this: Only me")).toBeVisible();
    expect(screen.getByRole("group", { name: "Post type" })).toBeVisible();
  });

  it("opens audience settings from the byline, focuses the selector and returns to the opener", async () => {
    const { user } = renderComposer({ initialContent: "An unfinished note" });
    const desk = screen.getByRole("form", { name: "New post" });
    const audience = within(desk).getByRole("button", { name: "Who can see this: Everyone" });
    await user.click(audience);
    const visibility = screen.getByRole("combobox", { name: "Who can see this" });
    expect(visibility).toHaveFocus();
    expect(audience).toHaveAttribute("aria-controls", screen.getByRole("group", { name: "Options" }).id);
    await user.click(visibility);
    await user.click(await screen.findByRole("option", { name: "Only me" }));
    expect(audience).toHaveAccessibleName("Who can see this: Only me");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Options" })).toBeNull();
    expect(audience).toHaveFocus();
    expect(screen.getByLabelText("Write a post")).toHaveValue("An unfinished note");
    expect(readDraft(localStorage, draftStorageKey(author.id))?.options.visibility).toBe("onlyMe");
  });

  it("does not describe a private account's default readership as everyone or change its draft policy", async () => {
    const { user } = renderComposer({ currentUser: { ...author, isPrivate: true }, initialContent: "First note" });
    const byline = screen.getByRole("button", { name: "Who can see this: Private account" });
    expect(byline).toHaveTextContent("Private account");
    await user.click(byline);
    const visibility = screen.getByRole("combobox", { name: "Who can see this" });
    expect(visibility).toHaveTextContent("Everyone");
    await user.click(visibility);
    await user.click(await screen.findByRole("option", { name: "Friends only" }));
    expect(byline).toHaveAccessibleName("Who can see this: Friends only");
  });
  it("keeps inserted emoji intact across editing, preview, draft storage and publishing", async () => {
    const onPosted = vi.fn();
    const { user } = renderComposer({ onPosted, initialContent: "hi!" });
    const text = screen.getByLabelText<HTMLTextAreaElement>("Write a post");
    await user.click(text);
    text.setSelectionRange(2, 2);
    const emoji = "👩🏽‍💻🇵🇱";
    const content = `hi${emoji}!`;
    await user.paste(emoji);
    expect(text).toHaveValue(content);
    expect(text.selectionStart).toBe(2 + emoji.length);
    expect(text).toHaveFocus();
    expect(readDraft(localStorage, draftStorageKey(author.id))?.content).toBe(content);
    await user.keyboard("{Control>}z{/Control}");
    expect(text).toHaveValue("hi!");
    await user.keyboard("{Control>}y{/Control}");
    expect(text).toHaveValue(content);
    await user.click(button("Preview"));
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(preview).toHaveTextContent(content);
    await user.click(button("Post"));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    const publish = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes("post.create"));
    expect(JSON.parse(String(publish?.[1]?.body))[0]).toMatchObject({ content, meta: { visibility: "public" } });
    expect(text).toHaveValue("");
  });

  it.each([
    ["Post", "post.create", {}],
    ["Reply", "post.create", { parentId: "root" }],
    ["Schedule", "post.create", { initialOptions: { schedule: "2035-09-10T10:00" } }],
    ["Publish thread", "social.createThread", { initialOptions: { mode: "thread" } }],
    ["Publish article", "social.createArticle", { initialOptions: { mode: "article", articleTitle: "News" } }],
  ] as const)("releases %s on acknowledgement, not on a slow feed refresh", async (label, procedure, props) => {
    const onPosted = vi.fn();
    const { user, client } = renderComposer({ ...props, initialContent: "First", onPosted });
    const text = screen.getByLabelText("parentId" in props ? "Write a reply" : "Write a post");
    const write = Promise.withResolvers<Response>();
    const refresh = Promise.withResolvers<string>();
    const server = vi.mocked(fetch);
    server.mockReturnValueOnce(write.promise);
    // Keep a real, active post query alive and hold its refetch open.
    const key = "parentId" in props
      ? trpc.post.byId.queryKey({ id: "root" })
      : trpc.post.list.infiniteQueryKey({ scheduledOnly: label === "Schedule" });
    const read = vi.fn(() => refresh.promise);
    const observer = new QueryObserver(client, {
      queryKey: [...key], queryFn: read, initialData: "before", staleTime: Infinity,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await user.click(button(label));
      await waitFor(() => expect(server).toHaveBeenCalledOnce());
      expect(String(server.mock.calls[0]?.[0])).toContain(procedure);
      expect(text).toBeDisabled();
      expect(text).toHaveValue("First");
      expect(onPosted).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();

      const result = { id: "created", posts: [{ id: "created" }] };
      await act(async () => write.resolve(success(result)));
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      expect(client.isFetching()).toBe(1);
      expect(onPosted).toHaveBeenCalledWith(result);
      await waitFor(() => expect(text).toBeEnabled());
      expect(text).toHaveValue("");
      expect(server).toHaveBeenCalledOnce(); // no unrelated friendsOverview refresh
      fireEvent.change(text, { target: { value: "Next draft" } });
      expect(button("parentId" in props ? "Reply" : "Post")).toBeEnabled();
      await act(async () => refresh.resolve("after"));
      await waitFor(() => expect(client.isFetching()).toBe(0));
      expect(text).toHaveValue("Next draft");
      expect(onPosted).toHaveBeenCalledOnce();
    } finally {
      refresh.resolve("after");
      unsubscribe();
    }
  });

  it("submits a restricted audience in one write and preserves the entire draft until commit", async () => {
    const key = draftStorageKey(author.id);
    const onPosted = vi.fn();
    const policy = { visibility: "friends", spoiler: true, quotePolicy: "nobody" } as const;
    const { user } = renderComposer({ onPosted, initialContent: "For my friends", initialOptions: policy });
    const text = screen.getByLabelText("Write a post");
    const server = vi.mocked(fetch);
    const pending = Promise.withResolvers<Response>();
    server.mockReturnValueOnce(pending.promise);
    await user.click(button("Post"));
    await waitFor(() => expect(server).toHaveBeenCalledOnce());
    expect(String(server.mock.calls[0]?.[0])).toContain("post.create");
    expect(JSON.parse(String(server.mock.calls[0]?.[1]?.body))[0]).toMatchObject({
      content: "For my friends", meta: policy,
    });
    expect(onPosted).not.toHaveBeenCalled();
    expect(text).toHaveValue("For my friends");
    expect(readDraft(localStorage, key)?.options).toMatchObject(policy);
    await act(async () => pending.reject(new Error("Publication failed")));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(text).toHaveValue("For my friends");
    expect(readDraft(localStorage, key)?.options).toMatchObject(policy);
    expect(onPosted).not.toHaveBeenCalled();

    server.mockResolvedValueOnce(success({ id: "created", social: policy }));
    await user.click(button("Post"));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    const writes = server.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(writes).toHaveLength(2);
    const attempts = writes.map(([, options]) => JSON.parse(String(options?.body))[0].attempt);
    expect(attempts[0]).toMatchObject({ authorId: author.id, key: expect.any(String) });
    expect(attempts[1]).toEqual(attempts[0]);
    expect(writes.every(([url]) => String(url).includes("post.create"))).toBe(true);
    expect(text).toHaveValue("");
    expect(readDraft(localStorage, key)).toBeNull();
  });

  it("reuses the submission across a lost acknowledgement and remount, not after successful publication", async () => {
    const server = vi.mocked(fetch);
    const url = "https://example.test/fixture.png";
    const original = renderComposer({
      initialContent: "Latest", initialOptions: { showImage: true, imageUrl: url, imageAlt: "Sample" },
    });
    server.mockRejectedValueOnce(new Error("Connection interrupted"));
    await original.user.click(button("Post"));
    expect(await screen.findByRole("alert")).toBeVisible();
    const key = draftStorageKey(author.id);
    const saved = readDraft(localStorage, key);
    expect(saved?.attempt?.key).toBeTruthy();
    expect(saved?.options).toMatchObject({ showImage: true, imageUrl: url, imageAlt: "Sample" });
    original.unmount();

    const onPosted = vi.fn();
    const current = renderComposer({ onPosted });
    await current.user.click(button("Post"));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    expect(readDraft(localStorage, key)).toBeNull();
    current.unmount();

    const next = renderComposer({
      onPosted, initialContent: "Latest", initialOptions: { showImage: true, imageUrl: url, imageAlt: "Sample" },
    });
    await next.user.click(button("Post"));
    await waitFor(() => expect(onPosted).toHaveBeenCalledTimes(2));
    const writes = server.mock.calls.filter(([, options]) => options?.method === "POST")
      .map(([, options]) => JSON.parse(String(options?.body))[0]);
    expect(writes).toHaveLength(3);
    expect(writes[0].attempt).toEqual(saved?.attempt);
    expect(writes[1]).toEqual(writes[0]);
    expect(writes[2].attempt.key).not.toEqual(saved?.attempt?.key);
  });

  it("keeps an in-memory retry during storage failure and rotates the key after edits", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
    const server = vi.mocked(fetch);
    const onPosted = vi.fn();
    const { user } = renderComposer({ initialContent: "First", onPosted });
    for (let i = 0; i < 2; i++) {
      server.mockRejectedValueOnce(new Error("Connection interrupted"));
      await user.click(button("Post"));
      expect(await screen.findByRole("alert")).toBeVisible();
    }
    fireEvent.change(screen.getByLabelText("Write a post"), { target: { value: "Edited" } });
    await user.click(button("Post"));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    const keys = server.mock.calls.filter(([, options]) => options?.method === "POST")
      .map(([, options]) => JSON.parse(String(options?.body))[0].attempt.key);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it.each([
    ["Post", {}],
    ["Schedule", { schedule: "2035-09-10T10:00" }],
    ["Publish thread", { mode: "thread" }],
    ["Publish article", { mode: "article", articleTitle: "News" }],
  ] as const)("a late %s success does not erase the next draft saved in another tab", async (label, initialOptions) => {
    const onPosted = vi.fn();
    const { user } = renderComposer({ initialContent: "First", initialOptions, onPosted });
    const pending = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    await user.click(button(label));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    const key = draftStorageKey(author.id);
    saveDraft(localStorage, key, { content: "Second", options: { visibility: "onlyMe" } });
    await act(async () => pending.resolve(success({ id: "created", posts: [{ id: "created" }] })));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    expect(readDraft(localStorage, key)).toMatchObject({ content: "Second", options: { visibility: "onlyMe" } });
  });

  it.each(["success", "failure", "edited"] as const)("tracks a restored pending submission through %s", async (outcome) => {
    const { user, client, unmount } = renderComposer({ initialContent: "First" });
    const pending = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    await user.click(button("Post"));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    unmount();
    render(<QueryClientProvider client={client}><I18nProvider>
      <PostComposer currentUser={author} />
    </I18nProvider></QueryClientProvider>);
    const field = screen.getByLabelText("Write a post");
    expect(field).toHaveValue("First");
    expect(field).toBeEnabled();
    expect(button("Posting...")).toBeDisabled();
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    if (outcome === "edited") {
      fireEvent.change(field, { target: { value: "Second" } });
      expect(button("Post")).toBeEnabled();
    }
    await act(async () => {
      if (outcome === "failure") pending.reject(new Error("Connection interrupted"));
      else pending.resolve(success({ id: "created" }));
    });
    await waitFor(() => expect(client.isMutating()).toBe(0));
    const remaining = outcome === "edited" ? "Second" : outcome === "failure" ? "First" : "";
    await waitFor(() => expect(field).toHaveValue(remaining));
    if (outcome === "failure") expect(await screen.findByRole("alert")).toBeVisible();
    if (remaining) expect(button("Post")).toBeEnabled();
    else expect(button("Post")).toBeDisabled();
    expect(readDraft(localStorage, draftStorageKey(author.id))?.content ?? "").toBe(remaining);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("cleans up the submitting author's draft without announcing or refreshing in a new account", async () => {
    const onPosted = vi.fn();
    const notify = vi.spyOn(toast, "success");
    const { user, client, unmount } = renderComposer({ initialContent: "First", onPosted });
    setCachedViewer(client, author.id);
    const pending = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    await user.click(button("Post"));
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(readDraft(localStorage, draftStorageKey(author.id))?.content).toBe("First");
    unmount();
    setCachedViewer(client, "other");
    const refresh = vi.spyOn(client, "invalidateQueries");
    saveDraft(localStorage, draftStorageKey("other"), { content: "Other", options: {} });
    await act(async () => pending.resolve(success({ id: "created" })));
    await waitFor(() => expect(readDraft(localStorage, draftStorageKey(author.id))).toBeNull());
    expect(readDraft(localStorage, draftStorageKey("other"))?.content).toBe("Other");
    expect(notify).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(onPosted).not.toHaveBeenCalled();
  });

  it("never fetches a preview or transmits an unsent link in the background", async () => {
    vi.useFakeTimers();
    try {
      const content = "See https://example.test/notes?draft=private";
      renderComposer({ initialContent: content });
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
      expect(fetch).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Write a post")).toHaveValue(content);
    } finally {
      vi.useRealTimers();
    }
  });

  it("guides a single Ask without publishing the prompts or changing its audience", async () => {
    const onPosted = vi.fn();
    const policy = { visibility: "friends", quotePolicy: "nobody" } as const;
    const { user } = renderComposer({ onPosted, initialOptions: policy });
    const text = screen.getByLabelText("Write a post");
    await user.click(button("Ask template"));
    expect(text).toHaveFocus();
    expect(text).toHaveValue("#Ask ");
    expect(text).toHaveAccessibleDescription(/What have you tried so far/);
    expect(button("Post")).toBeDisabled();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(fetch).not.toHaveBeenCalled();

    const content = "#Ask How can I keep my basil alive?\nI moved it to the window.";
    fireEvent.change(text, { target: { value: content } });
    expect(readDraft(localStorage, draftStorageKey(author.id))).toMatchObject({ content, options: policy });
    await user.click(button("Ask template"));
    expect(text).toHaveValue(content.slice(5));
    expect(screen.queryByText("What have you tried so far?")).not.toBeInTheDocument();
    await user.keyboard("{Control>}z{/Control}");
    expect(text).toHaveValue(content);
    expect(button("Ask template")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("Post"));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    const writes = vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === "POST");
    expect(writes).toHaveLength(1);
    expect(String(writes[0]?.[0])).toContain("post.create");
    expect(JSON.parse(String(writes[0]?.[1]?.body))[0]).toMatchObject({ content, meta: policy });
  });

  it("keeps the Ask template out of replies, other formats, full drafts and already tagged questions", async () => {
    const { user, unmount } = renderComposer({ initialContent: "Any tips? #ask" });
    const ask = () => screen.queryByRole("button", { name: "Ask template" });
    expect(ask()).toBeNull();
    const text = screen.getByLabelText("Write a post");
    fireEvent.change(text, { target: { value: "x".repeat(276) } });
    expect(ask()).toBeNull();
    fireEvent.change(text, { target: { value: "x".repeat(275) } });
    expect(ask()).toBeEnabled();
    await user.click(button("Thread"));
    expect(ask()).toBeNull();
    await user.click(button("Article"));
    expect(ask()).toBeNull();
    unmount();
    renderComposer({ parentId: "root" });
    expect(ask()).toBeNull();
  });

  it("offers modes before focus, keeps one body, and previews the right format and limit", async () => {
    const { user } = renderComposer();
    const text = screen.getByLabelText("Write a post");
    expect(button("Single post")).toHaveAttribute("aria-pressed", "true");
    await user.click(button("Thread"));
    expect(text).toHaveAttribute("maxlength", "5600");
    const body = "An update from the team. ".repeat(14);
    fireEvent.change(text, { target: { value: body } });
    await user.click(button("Preview"));
    const preview = screen.getByRole("region", { name: "Preview" });
    expect(within(preview).getByText("Thread 2/2")).toBeInTheDocument();
    expect(button("Publish thread")).toBeEnabled();

    await user.click(button("Single post"));
    expect(button("Post")).toBeDisabled();
    expect(text).toHaveValue(body);
    await user.click(button("Article"));
    expect(text).toHaveAttribute("maxlength", "20000");
    expect(button("Publish article")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Article title"), { target: { value: "Team news" } });
    expect(button("Publish article")).toBeEnabled();
    expect(within(preview).getByRole("heading", { name: "Team news" })).toBeVisible();
    expect(text).toHaveValue(body);
  });

  it("reflects a restored audience and warns when only single posts can be scheduled", async () => {
    const key = draftStorageKey(author.id);
    saveDraft(localStorage, key, {
      content: "For my friends",
      options: { schedule: "2030-10-10T10:00", visibility: "friends" },
    });
    const { user } = renderComposer();
    expect(screen.getByText("Draft restored")).toBeVisible();
    expect(screen.getByText("Friends only")).toBeVisible();
    expect(button("Schedule")).toBeEnabled();
    await user.click(button("Article"));
    expect(screen.getByText(/publish immediately without a poll/)).toBeVisible();
    expect(screen.getByText("Draft saved")).toBeVisible();
    await user.click(button("Single post"));
    expect(button("Schedule")).toBeEnabled();
    expect(readDraft(localStorage, key)?.options).toMatchObject({ visibility: "friends", schedule: "2030-10-10T10:00" });
  });

  it.each([
    ["post", "Post", "post.create"],
    ["thread", "Publish thread", "social.createThread"],
    ["article", "Publish article", "social.createArticle"],
  ] as const)("keeps disabled images out of a restored %s", async (mode, label, procedure) => {
    const key = draftStorageKey(author.id);
    const imageUrl = "https://example.test/cover.jpg";
    const gallery = [imageUrl, "https://example.test/secondary.jpg"];
    saveDraft(localStorage, key, {
      content: "Text only",
      options: { mode, articleTitle: "News", imageUrl, gallery },
    });
    const first = renderComposer();
    expect(button("Image")).toHaveAttribute("aria-pressed", "true");
    await first.user.click(button("Image"));
    expect(readDraft(localStorage, key)?.options).toMatchObject({ showImage: false, imageUrl, gallery });
    first.unmount();

    const onPosted = vi.fn();
    const { user } = renderComposer({ onPosted });
    expect(button("Image")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/Images are off/)).toBeVisible();
    fireEvent.drop(screen.getByLabelText("Write a post"), {
      dataTransfer: { files: [new File(["photo"], "new.png", { type: "image/png" })] },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/Images are off/);
    expect(button("Image")).toHaveAttribute("aria-pressed", "false");
    const server = vi.mocked(fetch);
    server.mockResolvedValueOnce(success({ id: "created", posts: [{ id: "created" }] }));
    await user.click(button(label));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    const writes = server.mock.calls.filter(([, options]) => options?.method === "POST");
    expect(writes).toHaveLength(1);
    expect(String(writes[0]?.[0])).toContain(procedure);
    expect(String(writes[0]?.[1]?.body)).not.toContain("example.test");
  });

  it("blocks restricted uploads from paste, drop and pickers before a file leaves the device", async () => {
    const upload = vi.spyOn(uploads, "uploadImage");
    const { user } = renderComposer({ initialContent: "Friends", initialOptions: { visibility: "friends" } });
    const text = screen.getByLabelText("Write a post");
    const file = new File(["photo"], "new.png", { type: "image/png" });
    fireEvent.paste(text, { clipboardData: { items: [{ kind: "file", type: file.type, getAsFile: () => file }] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/Images require a public post/);
    await user.click(button("Image"));
    expect(screen.queryByLabelText("Add gallery photos")).toBeNull();
    expect(screen.queryByLabelText("Image URL")).toBeNull();
    fireEvent.drop(text, { dataTransfer: { files: [file] } });
    expect(upload).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(button("Post")).toBeEnabled();
  });

  it("keeps attached drafts local after audience narrowing until the author turns images off", async () => {
    const imageUrl = "https://example.test/image.jpg";
    const content = "Notes https://example.test/article";
    const { user } = renderComposer({ initialContent: content, initialOptions: { imageUrl, gallery: [imageUrl] } });
    expect(screen.getByText(/Anyone with the link/)).toBeVisible();
    await user.click(button("Options"));
    await user.click(screen.getByRole("combobox", { name: "Who can see this" }));
    await user.click(await screen.findByRole("option", { name: "Only me" }));
    expect(button("Post")).toBeDisabled();
    expect(screen.getByText(/Images require a public post/)).toBeVisible();
    const text = screen.getByLabelText("Write a post");
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(readDraft(localStorage, draftStorageKey(author.id))?.options).toMatchObject({
      visibility: "onlyMe", imageUrl, gallery: [imageUrl],
    });
    await user.click(button("Image"));
    await user.click(button("Post"));
    await waitFor(() => expect(text).toHaveValue(""));
    const body = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes("post.create"))?.[1]?.body;
    expect(JSON.parse(String(body))[0]).toMatchObject({ content, imageUrl: null, meta: { visibility: "onlyMe" } });
    expect(String(body)).not.toContain(imageUrl);
  });

  it("appends pasted files to a gallery without replacing its primary or exceeding eight images", async () => {
    const key = draftStorageKey(author.id);
    const gallery = Array.from({ length: 7 }, (_, i) => `https://example.test/${i}.png`);
    const url = "https://example.test/new.png";
    const upload = vi.spyOn(uploads, "uploadImage").mockResolvedValue(url);
    renderComposer({ initialContent: "Photos", initialOptions: { imageUrl: gallery[0], imageAlt: "Beach", gallery } });
    const text = screen.getByLabelText("Write a post");
    const file = new File(["photo"], "new.png", { type: "image/png" });
    const image = { kind: "file", type: file.type, getAsFile: () => file };
    fireEvent.paste(text, { clipboardData: { items: [image] } });
    await screen.findByText("Gallery photos: 8/8");
    fireEvent.paste(text, { clipboardData: { items: [image] } });
    expect(upload).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledWith(file, "publicPost");
    await waitFor(() => expect(readDraft(localStorage, key)?.options).toMatchObject({
      imageUrl: gallery[0], imageAlt: "Beach", gallery: [...gallery, url],
    }));
  });

  it("does not claim to save a draft when local storage is full", async () => {
    renderComposer();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
    fireEvent.change(screen.getByLabelText("Write a post"), { target: { value: "Keep me" } });
    expect(screen.getByText("Draft not saved on this device")).toBeVisible();
    expect(screen.queryByText("Draft saved")).toBeNull();
    expect(button("Post")).toBeEnabled();
  });

  it("keeps a failed reply in the editor and retries once, without submitting during IME composition", async () => {
    const onPosted = vi.fn();
    const { user } = renderComposer({ parentId: "p1", onPosted });
    const text = screen.getByLabelText("Write a reply");
    expect(screen.queryByRole("group", { name: "Post type" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Options" })).toBeNull();
    await user.type(text, "hello");
    const server = vi.mocked(fetch);
    server.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(success({ id: "new" }));
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true, isComposing: true });
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true, keyCode: 229 });
    expect(server).not.toHaveBeenCalled();
    await user.click(button("Reply"));
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(text).toHaveValue("hello");
    expect(readDraft(localStorage, draftStorageKey(author.id, "p1"))?.content).toBe("hello");

    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(text, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(onPosted).toHaveBeenCalledTimes(1));
    expect(server).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(server.mock.calls[1]?.[1]?.body))[0]).toMatchObject({ content: "hello", parentId: "p1", meta: { visibility: "inherit" } });
    expect(text).toHaveValue("");
    expect(readDraft(localStorage, draftStorageKey(author.id, "p1"))).toBeNull();
  });

  it("ignores stale autocomplete results and keeps the selected option connected to the textarea", async () => {
    const { client, user } = renderComposer({ parentId: "p1" });
    const delayed = Promise.withResolvers<unknown>();
    vi.spyOn(client, "fetchQuery")
      .mockImplementationOnce(() => delayed.promise)
      .mockResolvedValueOnce({ users: [], hashtags: ["camp", "camera"] });
    const text = screen.getByLabelText("Write a reply");
    await user.click(text);
    fireEvent.change(text, { target: { value: "#c" } });
    fireEvent.change(text, { target: { value: "#ca" } });
    const camera = await screen.findByRole("option", { name: "#camera" });
    await act(async () => delayed.resolve({ users: [], hashtags: ["old"] }));
    await user.keyboard("{ArrowDown}");
    expect(text).toHaveAttribute("aria-activedescendant", camera.id);
    await user.keyboard("{Enter}");
    expect(text).toHaveValue("#camera ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

it("keeps language undeclared by default and sends only the author's explicit preview selection", async () => {
  vi.stubEnv("VITE_FOR_YOU_PREVIEW", "true");
  try {
    const onPosted = vi.fn();
    const { user } = renderComposer({ onPosted, initialContent: "Hello" });
    await user.click(button("Options"));
    const language = screen.getByRole("combobox", { name: "Post language (optional)" });
    expect(language).toHaveTextContent("Not specified");
    await user.click(language);
    await user.click(await screen.findByRole("option", { name: "Polski" }));
    await waitFor(() => expect(readDraft(localStorage, draftStorageKey(author.id))?.options.language).toBe("pl"));
    await user.click(button("Post"));
    await waitFor(() => expect(onPosted).toHaveBeenCalledOnce());
    const publish = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes("post.create"));
    expect(JSON.parse(String(publish?.[1]?.body))[0].meta.language).toBe("pl");
    await user.click(button("Options"));
    expect(screen.getByRole("combobox", { name: "Post language (optional)" })).toHaveTextContent("Not specified");
  } finally { vi.unstubAllEnvs(); }
});
