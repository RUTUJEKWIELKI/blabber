import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { LocalFilePreview } from "./local-file-preview";
import { openLocalMedia } from "./local-media-preview";

afterEach(() => {vi.restoreAllMocks();vi.unstubAllGlobals();});
const goodUrl = `blob:${window.location.origin}/37ef5274-235d-4c64-b63f-0269627ddacf`;
const png = Uint8Array.of(137,80,78,71,13,10,26,10);
const webm = Uint8Array.of(26,69,223,163);
function objectUrls(value = goodUrl) {
  const blob = vi.fn(() => value);
  const release = vi.fn();
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {createObjectURL:blob,revokeObjectURL:release}));
  return {blob,release};
}

it("creates local image previews on request, releases them on clear, and never fetches or uploads", async () => {
  const {blob,release} = objectUrls();
  const network = vi.spyOn(window, "fetch").mockRejectedValue(new Error("unexpected network request"));
  render(<LocalFilePreview/>);
  const input = screen.getByLabelText("Local file preview");
  fireEvent.click(screen.getByText("Local file preview"));
  const file = new File([png], "sample photo.png", {type:"image/png"});
  fireEvent.change(input, {target:{files:[file]}});
  await waitFor(() => expect(blob).toHaveBeenCalledWith(file));
  expect(screen.getByRole("img", {name:file.name})).toHaveAttribute("src",goodUrl);
  fireEvent.click(screen.getByRole("button", {name:"Clear"}));
  expect(release).toHaveBeenCalledWith(goodUrl);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(network).not.toHaveBeenCalled();
});

it("shows only metadata for documents instead of interpreting them", () => {
  const {blob} = objectUrls();
  const {container} = render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  fireEvent.change(screen.getByLabelText("Local file preview"), {target:{files:[new File(["document"], "notes.html", {type:"text/html"})]}});
  expect(screen.getByText("notes.html")).toBeInTheDocument();
  expect(blob).not.toHaveBeenCalled();
  expect(container.querySelector("iframe, object, embed, video, img")).toBeNull();
});

it("treats a filename as literal text and image description, never as markup", async () => {
  const {blob,release}=objectUrls();
  const view=render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  const file=new File([png],'Photo <strong>example</strong> "quoted".png',{type:"image/png"});
  fireEvent.change(screen.getByLabelText("Local file preview"),{target:{files:[file]}});
  const image=await screen.findByRole("img",{name:file.name});
  expect(image).toHaveAttribute("src",goodUrl);
  expect(screen.getByText(file.name)).toBeInTheDocument();
  expect(view.container.querySelector("strong")).toBeNull();
  expect(blob).toHaveBeenCalledOnce();
  fireEvent.error(image);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(release).toHaveBeenCalledWith(goodUrl);
});

it("uses the native video source only for selected video files and releases it on replacement", async () => {
  const {blob,release}=objectUrls();const view=render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  const input=screen.getByLabelText("Local file preview");
  const file=new File([webm],"clip.webm",{type:"video/webm"});
  fireEvent.change(input,{target:{files:[file]}});
  await waitFor(() => expect(view.container.querySelector("video")).toHaveAttribute("src",goodUrl));
  expect(blob).toHaveBeenCalledWith(file);
  fireEvent.change(input,{target:{files:[new File(["document"],"document.html",{type:"text/html"})]}});
  expect(view.container.querySelector("video,iframe,object,embed")).toBeNull();
  expect(release).toHaveBeenCalledWith(goodUrl);
});

it("never creates a URL for a document mislabeled as a raster photo", async () => {
  const {blob} = objectUrls();
  const {container} = render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  const file = new File(["This is a text document."], "cover.png", {type:"image/png"});
  fireEvent.change(screen.getByLabelText("Local file preview"), {target:{files:[file]}});
  await screen.findByRole("status");
  expect(blob).not.toHaveBeenCalled();
  expect(container.querySelector("img,video,iframe,object,embed")).toBeNull();
  expect(screen.getByText(file.name)).toBeVisible();
});

it.each([
  "https://example.test/poster.png",
  "blob:https://example.invalid/37ef5274-235d-4c64-b63f-0269627ddacf",
  `${goodUrl}?preview`,
  `${goodUrl}#fragment`,
  `blob:${window.location.origin}/file-name.png`,
])("rejects a noncanonical browser URL and releases it: %s", async (value) => {
  const {release} = objectUrls(value);
  const {container} = render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  fireEvent.change(screen.getByLabelText("Local file preview"), {target:{files:[new File([png], "cover.png", {type:"image/png"})]}});
  await screen.findByRole("status");
  expect(container.querySelector("img,video")).toBeNull();
  expect(release).toHaveBeenCalledWith(value);
});

it("cancels the header read when a different file is chosen immediately", async () => {
  const {blob} = objectUrls();
  const {container} = render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  const input = screen.getByLabelText("Local file preview");
  const old = new File([png], "first.png", {type:"image/png"});
  const next = new File([webm], "second.webm", {type:"video/webm"});
  fireEvent.change(input, {target:{files:[old]}});
  fireEvent.change(input, {target:{files:[next]}});
  await waitFor(() => expect(container.querySelector("video")).toHaveAttribute("src",goodUrl));
  expect(container.querySelector("img")).toBeNull();
  expect(blob).toHaveBeenCalledTimes(1);
  expect(blob).toHaveBeenCalledWith(next);
});

it("releases a rejected URL before reporting failure, without relying on React cleanup", async () => {
  const invalid = `blob:${window.location.origin}/file-name.png`;
  const { release } = objectUrls(invalid);
  const ready = vi.fn();
  const failed = vi.fn(() => release.mock.calls.length);
  const close = openLocalMedia(new File([png], "cover.png", { type: "image/png" }), ready, failed);
  try {
    await waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(failed).toHaveReturnedWith(1);
    expect(release).toHaveBeenCalledWith(invalid);
    expect(ready).not.toHaveBeenCalled();
  } finally {
    close();
  }
  expect(release).toHaveBeenCalledOnce();
});
