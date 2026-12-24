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
