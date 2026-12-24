import { describe, expect, it, vi } from "vitest";
import { cropTransform, moveCrop, encodeCrop, hasAnimationChunk, INITIAL_CROP, keepAnimatedOriginal, outputFrame } from "./artwork-crop";
import { cropLabels } from "./i18n/artwork-crop";
import { SUPPORTED_LANGUAGES } from "./preferences";

describe("local artwork geometry", () => {
  it("never exposes an uncovered edge for extreme sources, turns, zoom or pan", () => {
    for (const [width, height] of [[1, 1200], [1000, 1000], [2048, 320], [390, 844]] as const) {
      for (const frame of [outputFrame("avatar", false), outputFrame("banner", false), outputFrame("banner", true)]) {
        for (const turns of [0, 1, 2, 3]) for (const zoom of [1, 2, 4]) for (const pan of [-10, -1, 0, 1, 10]) {
          const g = cropTransform({ width, height }, frame, { x: pan, y: -pan, zoom, turns });
          const halfW = (turns % 2 ? height : width) * g.scale / 2;
          const halfH = (turns % 2 ? width : height) * g.scale / 2;
          expect(g.cx - halfW).toBeLessThanOrEqual(1e-6);
          expect(g.cy - halfH).toBeLessThanOrEqual(1e-6);
          expect(g.cx + halfW).toBeGreaterThanOrEqual(frame.width - 1e-6);
          expect(g.cy + halfH).toBeGreaterThanOrEqual(frame.height - 1e-6);
        }
      }
    }
  });

  it("exposes exactly the centered 80% of a 5:2 profile cover in a 2:1 frame", () => {
    const source = outputFrame("banner", false);
    const phone = cropTransform(source, { width: 390, height: 195 }, INITIAL_CROP);
    const left = source.width / 2 - phone.cx / phone.scale;
    expect(left).toBeCloseTo(source.width * 0.1);
    expect(390 / phone.scale).toBeCloseTo(source.width * 0.8);
  });

  it("keeps the pinched source point directly under the moving midpoint at both zoom limits", () => {
    const source = { width: 3000, height: 1750 }, frame = { width: 1500, height: 600 };
    const from = { x: 700, y: 310 }, to = { x: 730, y: 320 };
    const old = { ...INITIAL_CROP, zoom: 2 };
    const before = cropTransform(source, frame, old);
    const result = moveCrop(source, frame, old, from, to, 10);
    const after = cropTransform(source, frame, result);
    expect(result.zoom).toBe(4);
    expect((from.x-before.cx)/before.scale).toBeCloseTo((to.x-after.cx)/after.scale);
    expect((from.y-before.cy)/before.scale).toBeCloseTo((to.y-after.cy)/after.scale);
    expect(moveCrop(source, frame, result, to, from, 0.01).zoom).toBe(1);
  });

  it("recognizes APNG/WebP animation only at chunk boundaries and tolerates a short file", async () => {
    const chunk = (type: string, offset: number, tag: string) => {
      const file = new Uint8Array(64);
      file.set(new TextEncoder().encode(tag), offset);
      return hasAnimationChunk(file.buffer, type);
    };
    expect(chunk("image/png", 12, "acTL")).toBe(true);
    expect(chunk("image/webp", 12, "ANIM")).toBe(true);
    expect(chunk("image/png", 21, "acTL")).toBe(false);
    expect(chunk("image/webp", 21, "ANIM")).toBe(false);
    expect(hasAnimationChunk(new ArrayBuffer(4), "image/png")).toBe(false);
    for (const type of ["image/gif", "image/avif"]) expect(await keepAnimatedOriginal(new File(["x"], "fixture", { type }))).toBe(true);
  });

  it("chooses a compliant output instead of inventing an incorrect MIME or exceeding the room limit", async () => {
    const large = new Blob([new Uint8Array(64)], { type: "image/webp" });
    const acceptable = new Blob(["small"], { type: "image/webp" });
    const encoder = vi.fn().mockImplementationOnce(cb => cb(large)).mockImplementationOnce(cb => cb(acceptable));
    const file = await encodeCrop({ toBlob: encoder } as unknown as HTMLCanvasElement, 32);
    expect(file).toMatchObject({ name: "artwork.webp", size: 5, type: "image/webp" });
    expect(encoder).toHaveBeenCalledTimes(2);
    const wrongMime = { toBlob: (cb: BlobCallback) => cb(new Blob(["x"], { type: "text/plain" })) };
    expect(await encodeCrop(wrongMime as HTMLCanvasElement, 512)).toBeNull();
  });

  it("has complete editor labels in every enabled language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const labels = cropLabels(language);
      expect(Object.values(labels)).toHaveLength(15);
      expect(Object.values(labels).every(label => label.trim())).toBe(true);
      if (language !== "en") expect(labels.hint).not.toBe(cropLabels("en").hint);
    }
  });
});
