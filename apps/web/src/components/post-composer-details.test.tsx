import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DraftOptions } from "@/lib/drafts";
import { I18nProvider } from "@/lib/i18n";
import { IMAGE_ACCEPT, uploadImage } from "@/lib/upload";
import { trpc } from "@/utils/trpc";
import { PostComposer } from "./post-composer";

vi.mock("@/lib/upload", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/upload")>(),
  uploadImage: vi.fn(),
}));

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("incommon:language", "en");
  vi.mocked(uploadImage).mockReset();
});

function compose(initialOptions: DraftOptions = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData([...trpc.social.friendsOverview.queryKey()], {
    lists: [{ id: "list-1", name: "Birdwatchers" }],
  });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <PostComposer currentUser={{ id: "user-1", name: "Alex" }} initialContent="Draft" initialOptions={initialOptions} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

describe("composer detail panels", () => {
  it("keeps audience and warning controls when reopened and can clear a scheduled time", async () => {
    const user = compose({ schedule: "2035-09-10T12:30" });
    await user.click(button("Options"));
    const visibility = screen.getByRole("combobox", { name: "Who can see this" });
    await user.click(visibility);
    await user.click(await screen.findByRole("option", { name: "One friend list" }));
    const list = screen.getByRole("combobox", { name: "Pick a list" });
    await user.click(list);
    await user.click(await screen.findByRole("option", { name: "Birdwatchers" }));
    await user.click(screen.getByRole("checkbox", { name: /Spoiler/ }));
    await user.type(screen.getByLabelText("Content warning"), "Lights");
    await user.click(button("Clear"));
    expect(screen.getByLabelText("Schedule publication time")).toHaveFocus();
    expect(screen.getByLabelText("Schedule publication time")).toHaveValue("");
    await user.keyboard("{Escape}");
    await user.click(button("Options"));
    expect(screen.getByRole("combobox", { name: "Pick a list" })).toHaveTextContent("Birdwatchers");
    expect(screen.getByRole("checkbox", { name: /Spoiler/ })).toBeChecked();
    expect(screen.getByLabelText("Content warning")).toHaveValue("Lights");
    expect(screen.getByLabelText("Content warning")).toHaveAttribute("maxlength", "120");
  });

  it("adds up to four poll choices, restores focus on removal and preserves collapsed values", async () => {
    const user = compose({ showPoll: true, pollOptions: ["Red", "Blue"] });
    expect(screen.getByLabelText("Option 1")).toHaveAttribute("maxlength", "80");
    expect(screen.queryByRole("button", { name: /Delete: Option/ })).toBeNull();
    await user.click(button("Add option"));
    expect(screen.getByLabelText("Option 3")).toHaveFocus();
    await user.keyboard("Green");
    await user.click(button("Add option"));
    expect(screen.getByLabelText("Option 4")).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Add option" })).toBeNull();
    await user.click(button("Delete: Option 2"));
    expect(screen.getByLabelText("Option 2")).toHaveFocus();
    await user.click(button("Poll"));
    expect(screen.queryByLabelText("Option 2")).toBeNull();
    await user.click(button("Poll"));
    expect(screen.getByLabelText("Option 2")).toHaveValue("Green");
  });

  it("caps galleries at eight, previews each image once and removes the mirrored primary with its alt", async () => {
    const user = compose({ showImage: true });
    vi.mocked(uploadImage).mockImplementation(async (file) => `https://example.test/${file.name}`);
    const input = screen.getByLabelText("Add gallery photos");
    expect(input).toHaveAttribute("accept", IMAGE_ACCEPT);
    const files = Array.from({ length: 10 }, (_, n) => new File(["image"], `${n}.png`, { type: "image/png" }));
    await user.upload(input, files);
    await screen.findByText("Gallery photos: 8/8");
    expect(uploadImage).toHaveBeenCalledTimes(8);
    expect(input).toBeDisabled();
    const media = screen.getByRole("group", { name: "Image" });
    expect(media.querySelectorAll("img")).toHaveLength(8);
    expect(screen.queryByLabelText("Image URL")).toBeNull();
    expect(media.querySelector("img")).toHaveAttribute("src", "https://example.test/0.png");
    await user.type(screen.getByLabelText("Alt text"), "Sky");
    expect(within(media).getByAltText("Sky")).toBeInTheDocument();
    await user.click(button("Remove image 1"));
    expect(input).toBeEnabled();
    expect(button("Remove image 1")).toHaveFocus();
    expect(media.querySelector("img")).toHaveAttribute("src", "https://example.test/1.png");
    expect(screen.getByLabelText("Alt text")).toHaveValue("");
    expect(media.querySelectorAll("img")).toHaveLength(7);
  });

  it("counts a restored primary photo toward the gallery cap and keeps its alt on that photo only", async () => {
    const original = "https://example.test/original.png";
    const user = compose({ imageUrl: original, imageAlt: "Original" });
    vi.mocked(uploadImage).mockImplementation(async (file) => `https://example.test/${file.name}`);
    const files = Array.from({ length: 8 }, (_, n) => new File(["image"], `${n}.png`, { type: "image/png" }));
    await user.upload(screen.getByLabelText("Add gallery photos"), files);
    await screen.findByText("Gallery photos: 8/8");
    expect(uploadImage).toHaveBeenCalledTimes(7);
    const media = screen.getByRole("group", { name: "Image" });
    expect(media.querySelectorAll("img")).toHaveLength(8);
    expect(media.querySelector("img")).toHaveAttribute("src", original);
    expect(within(media).getByAltText("Original")).toHaveAttribute("src", original);
    expect(screen.queryByLabelText("Upload image")).toBeNull();
    await user.click(button("Remove image 2"));
    expect(screen.getByLabelText("Alt text")).toHaveValue("Original");
    await user.click(button("Remove image 1"));
    expect(screen.getByLabelText("Alt text")).toHaveValue("");
    expect(within(media).queryByAltText("Original")).toBeNull();
  });

  it("keeps a legacy standalone image visible and removable if its draft also has a different gallery", async () => {
    const url = "https://example.test/legacy.png";
    const user = compose({ imageUrl: url, imageAlt: "Old photo", gallery: ["https://example.test/one.png"] });
    expect(screen.getByText(/feed shows the gallery/)).toBeInTheDocument();
    expect(screen.getByLabelText("Image URL")).toHaveValue(url);
    expect(screen.getByLabelText("Alt text")).toHaveValue("Old photo");
    await user.click(button("Remove image"));
    expect(screen.queryByLabelText("Image URL")).toBeNull();
    expect(screen.queryByText(/feed shows the gallery/)).toBeNull();
    expect(screen.getByLabelText("Alt text")).toHaveValue("");
    expect(screen.getByText("Gallery photos: 1/8")).toBeInTheDocument();
  });

  it("rejects a mixed batch before uploading and leaves the existing attachment intact", async () => {
    compose({ gallery: ["https://example.test/keep.png"] });
    const input = screen.getByLabelText("Add gallery photos");
    const good = new File(["image"], "ok.png", { type: "image/png" });
    const bad = new File(["bad"], "no.txt", { type: "text/plain" });
    fireEvent.change(input, { target: { files: [good, bad] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/image type is not supported/);
    expect(uploadImage).not.toHaveBeenCalled();
    expect(input).toBeEnabled();
    expect(screen.getByText("Gallery photos: 1/8")).toBeInTheDocument();
    fireEvent.click(button("Remove image 1"));
    expect(input).toHaveFocus();
  });

  it.each(["thread", "article"] as const)("shows only supported controls in a %s with a gallery", async (mode) => {
    const user = compose({ mode, showPoll: true, gallery: ["https://example.test/pic.png"] });
    await user.click(button("Options"));
    expect(screen.queryByLabelText("Schedule publication time")).toBeNull();
    expect(screen.queryByLabelText("Option 1")).toBeNull();
    expect(screen.queryByLabelText("Image URL")).toBeNull();
    expect(screen.queryByLabelText("Alt text")).toBeNull();
    expect(screen.getByLabelText("Add gallery photos")).toBeInTheDocument();
  });
});
