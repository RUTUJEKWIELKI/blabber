import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setLanguage } from "@/lib/preferences";
import { StoryEditorDialog } from "./story-editor";

const api = vi.hoisted(() => ({ publish: vi.fn(), upload: vi.fn(), deleteUpload: vi.fn() }));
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
  deleteAbandonedUpload: api.deleteUpload,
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
  api.deleteUpload.mockReset().mockResolvedValue(undefined);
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

  it("explains an empty custom audience and resets it after publishing", async () => {
    const { reopen } = start();
    fireEvent.change(screen.getByPlaceholderText("Write something for your story…"), { target: { value: "Just for Jules" } });
    fireEvent.click(screen.getByRole("combobox", { name: /Who can see this story/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Chosen people" }));
    expect(publishButton()).toBeDisabled();
    expect(screen.getByText(/Pick at least one person/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Jules" }));
    fireEvent.click(publishButton());
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1));
    await reopen();
    // The next draft starts from everyone, not a custom audience with
    // nobody picked and Publish silently disabled.
    fireEvent.change(screen.getByPlaceholderText("Write something for your story…"), { target: { value: "For all" } });
    expect(publishButton()).toBeEnabled();
    expect(screen.queryByText(/Pick at least one person/)).toBeNull();
  });

  it("removes a quiz option and keeps the correct answer pointing at the same option", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "More…" }));
    fireEvent.click(screen.getByRole("button", { name: "Quiz" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Option 1" }), { target: { value: "Moon" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Option 2" }), { target: { value: "Sun" } });
    fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Option 3" }), { target: { value: "Star" } });
    const radios = screen.getAllByRole("radio");
    fireEvent.click(radios[2]!); // Star is correct
    fireEvent.click(screen.getByRole("button", { name: "Delete Option 1" }));
    expect(screen.queryByDisplayValue("Moon")).toBeNull();
    fireEvent.click(publishButton());
    await waitFor(() => expect(api.publish.mock.calls[0]?.[0]).toMatchObject({
      elements: [{ type: "quiz", options: ["Sun", "Star"], correctIndex: 1 }],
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
    await act(async () => { finish("https://media.example/uploads/me/story.png"); });
    await waitFor(() => expect(screen.getByLabelText("Add a photo")).toBeEnabled());
    expect(publishButton()).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    // The abandoned object is queued for cleanup instead of orphaned.
    expect(api.deleteUpload).toHaveBeenCalledWith("https://media.example/uploads/me/story.png");
  });
});
