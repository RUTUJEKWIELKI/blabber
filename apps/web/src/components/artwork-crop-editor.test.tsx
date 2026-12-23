import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArtworkCropEditor } from "./artwork-crop-editor";

const photo = () => new File(["local"], "source.jpg", { type: "image/jpeg" });
beforeEach(() => {
  localStorage.setItem("incommon:language", "en");
  vi.stubGlobal("URL", Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => "blob:http://localhost/studio"),
    revokeObjectURL: vi.fn(),
  }));
  vi.stubGlobal("Image", class {
    naturalWidth = 2400; naturalHeight = 950;
    onload: (() => void) | null = null;
    set src(_url: string) { queueMicrotask(() => this.onload?.()); }
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.removeItem("incommon:language"); });

function fixture(type: "banner" | "avatar" = "banner", file: File = photo(), conversation = false) {
  const calls = new Map<HTMLCanvasElement, { drawImage: ReturnType<typeof vi.fn> }>();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function(this: HTMLCanvasElement) {
    const ctx = { save: vi.fn(), restore: vi.fn(), clearRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), drawImage: vi.fn() };
    calls.set(this, ctx);
    return ctx as unknown as CanvasRenderingContext2D;
  });
  const onApply = vi.fn(), onClose = vi.fn();
  const view = render(<ArtworkCropEditor file={file} kind={type} onApply={onApply} onClose={onClose} conversation={conversation} />);
  return { ...view, onApply, onClose, calls };
}

describe("crop studio", () => {
  it("does not offer an upload action during decode or submit when a delayed decode finishes after cancellation", async () => {
    let finish!: () => void;
    vi.stubGlobal("Image", class {
      naturalWidth = 100; naturalHeight = 75;
      onload: (() => void) | null = null;
      set src(_url: string) { finish = () => this.onload?.(); }
    });
    const first = fixture("banner");
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(screen.queryByRole("button", { name: "Use original" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply crop" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(first.onClose).toHaveBeenCalledOnce();
    first.unmount();
    await act(async () => finish());
    expect(first.onApply).not.toHaveBeenCalled();

    const original = photo();
    const second = fixture("banner", original);
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledTimes(2));
    await act(async () => finish());
    const apply = await screen.findByRole("button", { name: "Apply crop" });
    const keep = screen.getByRole("button", { name: "Use original" });
    expect(keep).not.toBe(apply);
    fireEvent.click(keep);
    expect(second.onApply).toHaveBeenCalledWith(original);
  });

  it("uses the actual export canvas for both device previews and supports keyboard framing", async () => {
    const user = userEvent.setup();
    const { calls, onApply } = fixture();
    const stage = await screen.findByRole("group", { name: "Position" }) as HTMLCanvasElement;
    const phone = document.querySelector<HTMLCanvasElement>('[data-cover-preview="phone"]')!;
    const desktop = document.querySelector<HTMLCanvasElement>('[data-cover-preview="desktop"]')!;
    expect(phone.width / phone.height).toBe(2);
    expect(desktop.width / desktop.height).toBe(2.5);
    for (const canvas of [phone, desktop]) expect(calls.get(canvas)?.drawImage.mock.calls[0]?.[0]).toBe(stage);
    await user.click(screen.getByText("Position", { selector: "summary" }));
    const horizontal = screen.getByRole("slider", { name: "Horizontal" });
    fireEvent.change(screen.getByRole("slider", { name: "Zoom" }), { target: { value: "2" } });
    stage.focus();
    await user.keyboard("{ArrowRight}");
    expect(horizontal).toHaveValue("0.04");
    await user.click(screen.getByRole("button", { name: "Rotate" }));
    expect(horizontal).toHaveValue("0");
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("slider", { name: "Zoom" })).toHaveValue("1");
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => cb(new Blob(["crop"], { type: "image/webp" })));
    await user.click(screen.getByRole("button", { name: "Apply crop" }));
    expect(onApply).toHaveBeenCalledOnce();
    expect(onApply.mock.calls[0]?.[0]).toMatchObject({ name: "artwork.webp", size: 4, type: "image/webp" });
  });

  it("pans with a captured pointer, clamps at the edge, and stops after cancellation", async () => {
    const { onApply } = fixture("banner", photo(), true);
    const stage = await screen.findByRole("group", { name: "Position" }) as HTMLCanvasElement;
    const phone = document.querySelector<HTMLCanvasElement>('[data-cover-preview="phone"]')!;
    const desktop = document.querySelector<HTMLCanvasElement>('[data-cover-preview="desktop"]')!;
    expect([phone.width, phone.height, desktop.width, desktop.height]).toEqual([390, 48, 960, 96]);
    vi.spyOn(stage, "setPointerCapture").mockImplementation(() => {});
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 720, height: 135 } as DOMRect);
    fireEvent.change(screen.getByRole("slider", { name: "Zoom" }), { target: { value: "2" } });
    fireEvent.click(screen.getByText("Position", { selector: "summary" }));
    const slider = screen.getByRole("slider", { name: "Vertical" });
    fireEvent.pointerDown(stage, { pointerId: 7, button: 0, clientX: 50, clientY: 50, pointerType: "touch" });
    fireEvent.pointerMove(stage, { pointerId: 7, clientX: 50, clientY: 10000, pointerType: "touch" });
    expect(slider).toHaveValue("1");
    fireEvent.pointerCancel(stage, { pointerId: 7 });
    fireEvent.pointerMove(stage, { pointerId: 7, clientX: 50, clientY: -10000 });
    expect(slider).toHaveValue("1");
    expect(onApply).not.toHaveBeenCalled();
    // Two touch contacts change zoom; lifting one resumes single-finger pan
    // without re-using the previous gesture's starting position.
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    fireEvent.pointerDown(stage, { pointerId: 1, button: 0, clientX: 100, clientY: 60, pointerType: "touch" });
    fireEvent.pointerDown(stage, { pointerId: 2, button: 0, clientX: 200, clientY: 60, pointerType: "touch" });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 400, clientY: 60, pointerType: "touch" });
    expect(screen.getByRole("slider", { name: "Zoom" })).toHaveValue("3");
    fireEvent.pointerUp(stage, { pointerId: 2 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 110, clientY: 60 });
    expect(screen.getByRole("slider", { name: "Zoom" })).toHaveValue("3");
  });

  it("drops a pending export on dismissal and releases the local object URL", async () => {
    const { unmount, onApply, onClose } = fixture("avatar");
    await screen.findByRole("button", { name: "Apply crop" });
    let finish!: BlobCallback;
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(cb => { finish = cb; });
    fireEvent.click(screen.getByRole("button", { name: "Apply crop" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
    unmount();
    await act(async () => finish(new Blob(["late"], { type: "image/webp" })));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/studio");
    expect(onApply).not.toHaveBeenCalled();
  });

  it("never flattens a GIF and sends its original bytes only on explicit selection", async () => {
    const gif = new File(["fixture"], "animation.gif", { type: "image/gif" });
    const { onApply } = fixture("banner", gif);
    await waitFor(() => expect(document.querySelectorAll('img[src^="blob:"]')).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Apply crop" })).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use original" }));
    expect(onApply).toHaveBeenCalledWith(gif);
  });
});
