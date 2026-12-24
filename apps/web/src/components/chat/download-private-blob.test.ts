import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadPrivateBlob } from "./secure-recovery";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("private downloads in the secure inbox", () => {
  it.each([false, true])("uses a download link and releases its local URL even if clicking fails (%s)", clickFails => {
    vi.useFakeTimers();
    const make = vi.fn(() => "blob:local-private-file");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: make, revokeObjectURL: revoke }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(document.body.contains(this)).toBe(true);
      expect(this.download).toBe("_report.html");
      expect(this.href).toBe("blob:local-private-file");
      expect(this.relList.contains("noreferrer")).toBe(true);
      if (clickFails) throw new Error("download unavailable");
    });
    const blob = new Blob(["<p>private file</p>"], { type: "application/octet-stream" });
    const download = () => downloadPrivateBlob(blob, "../report.html");
    if (clickFails) expect(download).toThrow("download unavailable");
    else download();
    expect(click).toHaveBeenCalledOnce();
    expect(make).toHaveBeenCalledExactlyOnceWith(blob);
    expect(document.querySelector('[href="blob:local-private-file"]')).toBeNull();
    expect(document.querySelector("iframe, object, embed")).toBeNull();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:local-private-file");
  });
});
