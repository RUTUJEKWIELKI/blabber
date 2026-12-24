import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { LocalFilePreview } from "./local-file-preview";

afterEach(() => {vi.restoreAllMocks();vi.unstubAllGlobals();});
function objectUrls() {
  const blob = vi.fn(() => "blob:local-fixture");
  const release = vi.fn();
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {createObjectURL:blob,revokeObjectURL:release}));
  return {blob,release};
}

it("creates local image previews on request, releases them on clear, and never fetches or uploads", () => {
  const {blob,release} = objectUrls();
  const network = vi.spyOn(window, "fetch").mockRejectedValue(new Error("unexpected network request"));
  render(<LocalFilePreview/>);
  const input = screen.getByLabelText("Local file preview");
  fireEvent.click(screen.getByText("Local file preview"));
  const file = new File(["image bytes"], "sample photo.png", {type:"image/png"});
  fireEvent.change(input, {target:{files:[file]}});
  expect(blob).toHaveBeenCalledWith(file);
  expect(screen.getByRole("img", {name:file.name})).toHaveAttribute("src","blob:local-fixture");
  fireEvent.click(screen.getByRole("button", {name:"Clear"}));
  expect(release).toHaveBeenCalledWith("blob:local-fixture");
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

it("treats a filename as literal text and image description, never as markup", () => {
  const {blob,release}=objectUrls();
  const view=render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  const file=new File(["image bytes"],'Photo <strong>example</strong> "quoted".png',{type:"image/png"});
  fireEvent.change(screen.getByLabelText("Local file preview"),{target:{files:[file]}});
  const image=screen.getByRole("img",{name:file.name});
  expect(image).toHaveAttribute("src","blob:local-fixture");
  expect(screen.getByText(file.name)).toBeInTheDocument();
  expect(view.container.querySelector("strong")).toBeNull();
  expect(blob).toHaveBeenCalledOnce();
  fireEvent.error(image);
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(release).toHaveBeenCalledWith("blob:local-fixture");
});

it("uses the native video source only for selected video files and releases it on replacement", () => {
  const {blob,release}=objectUrls();const view=render(<LocalFilePreview/>);
  fireEvent.click(screen.getByText("Local file preview"));
  const input=screen.getByLabelText("Local file preview");
  const file=new File(["fixture video bytes"],"clip.webm",{type:"video/webm"});
  fireEvent.change(input,{target:{files:[file]}});
  expect(view.container.querySelector("video")).toHaveAttribute("src","blob:local-fixture");
  expect(blob).toHaveBeenCalledWith(file);
  fireEvent.change(input,{target:{files:[new File(["document"],"document.html",{type:"text/html"})]}});
  expect(view.container.querySelector("video,iframe,object,embed")).toBeNull();
  expect(release).toHaveBeenCalledWith("blob:local-fixture");
});
