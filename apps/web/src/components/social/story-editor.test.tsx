import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setLanguage } from "@/lib/preferences";
import { StoryEditorDialog } from "./story-editor";

const api = vi.hoisted(() => ({ publish: vi.fn(), upload: vi.fn() }));
vi.mock("@/utils/trpc", () => ({
  trpcClient: {},
  trpc: {
    user: { search: { queryOptions: () => ({ queryKey: ["search"], queryFn: async () => [] }) } },
    social: {
      friendsOverview: { queryOptions: () => ({ queryKey: ["friends"], queryFn: async () => ({ friends: [{ user: { id: "friend-7", name: "Jules" } }] }) }) },
      createStory2: { mutationOptions: (options: object) => ({ ...options, mutationFn: api.publish }) },
      storyInteractions: { queryOptions: () => ({ queryKey: ["storyInteractions"], queryFn: async () => ({}) }) },
      interactStory: { mutationOptions: (options: object) => ({ ...options, mutationFn: vi.fn() }) },
    },
  },
}));
vi.mock("@/lib/upload", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/upload")>(), uploadImage: api.upload,
}));

function start() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const close = vi.fn();
  const element = (open: boolean) => <QueryClientProvider client={client}><StoryEditorDialog open={open} onClose={close} /></QueryClientProvider>;
  const view = render(element(true));
  return { close, reopen: async () => { view.rerender(element(false)); view.rerender(element(true)); } };
}
const publishButton = () => screen.getByRole("button", { name: "Publish story" });
beforeEach(() => {
  setLanguage("en");
  api.publish.mockReset().mockResolvedValue({});
  api.upload.mockReset();
});

describe("story editor publication guards", () => {
  it("does not allow a half-filled quiz to disappear into a successful publication", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "More…" }));
    fireEvent.click(screen.getByRole("button", { name: "Quiz" }));
    expect(publishButton()).toBeDisabled();
    expect(screen.getByText(/Complete this layer before publishing/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Option 1" }), { target: { value: "Moon" } });
    expect(publishButton()).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Option 2" }), { target: { value: "Sun" } });
    expect(publishButton()).toBeEnabled();
    fireEvent.click(publishButton());
    await waitFor(() => expect(api.publish.mock.calls[0]?.[0]).toMatchObject({
      elements: [{ type: "quiz", options: ["Moon", "Sun"], correctIndex: 0 }],
    }));
  });

  it("keeps a custom audience private and never silently falls back to everyone", async () => {
    start();
    fireEvent.change(screen.getByPlaceholderText("Write something for your story…"), { target: { value: "Just for Jules" } });
    fireEvent.click(screen.getByRole("combobox", { name: /Who can see this story/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Chosen people" }));
    expect(publishButton()).toBeDisabled();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Jules" }));
    fireEvent.click(publishButton());
    await waitFor(() => expect(api.publish.mock.calls[0]?.[0]).toMatchObject({
      audience: "custom", customAudienceIds: ["friend-7"], coAuthorIds: [],
    }));
  });

  it("ignores an upload which completes after the editor was closed and reopened", async () => {
    let finish!: (value: string) => void;
    api.upload.mockImplementation(() => new Promise<string>(resolve => { finish = resolve; }));
    const { reopen } = start();
    const file = new File(["photo"], "camera.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Add a photo"), { target: { files: [file] } });
    expect(publishButton()).toBeDisabled();
    await reopen();
    await act(async () => { finish("https://media.example/story.png"); });
    await waitFor(() => expect(screen.getByLabelText("Add a photo")).toBeEnabled());
    expect(publishButton()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
  });
});
