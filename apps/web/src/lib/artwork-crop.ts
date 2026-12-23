export type Size = { width: number; height: number };
export type Crop = { x: number; y: number; zoom: number; turns: number };
export const INITIAL_CROP: Crop = { x: 0, y: 0, zoom: 1, turns: 0 };
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function outputFrame(kind: "banner" | "avatar", conversation: boolean): Size {
  if (kind === "avatar") return { width: 512, height: 512 };
  return conversation ? { width: 1440, height: 270 } : { width: 1500, height: 600 };
}

// Offsets use the entire available margin, not a fraction of the canvas.
// Even a portrait rotated to landscape can never be dragged past an edge.
export function cropTransform(source: Size, frame: Size, crop: Crop) {
  const sideways = crop.turns % 2 !== 0;
  const w = sideways ? source.height : source.width;
  const h = sideways ? source.width : source.height;
  const scale = Math.max(frame.width / w, frame.height / h) * clamp(crop.zoom, 1, 4);
  const mx = Math.max(0, (w * scale - frame.width) / 2);
  const my = Math.max(0, (h * scale - frame.height) / 2);
  return {
    scale, mx, my, cx: frame.width / 2 + clamp(crop.x, -1, 1) * mx,
    cy: frame.height / 2 + clamp(crop.y, -1, 1) * my,
  };
}

export type FramePoint = { x: number; y: number };

/** Resize around the fingers, not around the image center. Both the old
 * and new midpoint are in output pixels. Clamping discards only movement
 * that would reveal empty space outside the source. */
export function moveCrop(size: Size, frame: Size, crop: Crop, from: FramePoint, to: FramePoint, factor = 1): Crop {
  const prior = cropTransform(size, frame, crop);
  const zoom = clamp(crop.zoom * factor, 1, 4);
  const next = cropTransform(size, frame, { ...crop, zoom });
  const ratio = next.scale / prior.scale;
  const cx = to.x - (from.x - prior.cx) * ratio;
  const cy = to.y - (from.y - prior.cy) * ratio;
  return { ...crop, zoom, x: next.mx ? clamp((cx - frame.width/2) / next.mx, -1, 1) : 0,
    y: next.my ? clamp((cy - frame.height/2) / next.my, -1, 1) : 0 };
}

export function paintCrop(canvas: HTMLCanvasElement, source: CanvasImageSource, size: Size, crop: Crop) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const { scale, cx, cy } = cropTransform(size, canvas, crop);
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.translate(cx, cy);
  ctx.rotate(crop.turns * Math.PI / 2);
  ctx.scale(scale, scale);
  ctx.drawImage(source, -size.width / 2, -size.height / 2, size.width, size.height);
  ctx.restore();
  return true;
}

/** Read the actual chunk table, not a substring that may occur in compressed pixels. */
export function hasAnimationChunk(bytes: ArrayBuffer, type: string) {
  const data = new DataView(bytes);
  const webp = type === "image/webp";
  if (!webp && type !== "image/png") return false;
  for (let at = webp ? 12 : 8; at + 8 <= data.byteLength;) {
    const tag = data.getUint32(at + (webp ? 0 : 4));
    if (tag === (webp ? 0x414e494d : 0x6163544c)) return true;
    const length = data.getUint32(at + (webp ? 4 : 0), webp);
    at += (webp ? 8 + length % 2 : 12) + length;
  }
  return false;
}

export async function keepAnimatedOriginal(file: File) {
  if (file.type === "image/gif" || file.type === "image/avif") return true;
  if (file.type !== "image/webp" && file.type !== "image/png") return false;
  return hasAnimationChunk(await file.arrayBuffer(), file.type);
}

/** Frozen source image and output dimensions never leave the browser. */
export async function encodeCrop(canvas: HTMLCanvasElement, maxBytes: number) {
  for (const quality of [0.9, 0.78, 0.6]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
    if (blob?.size && blob.size <= maxBytes && (blob.type === "image/webp" || blob.type === "image/png")) {
      return new File([blob], blob.type === "image/webp" ? "artwork.webp" : "artwork.png", { type: blob.type });
    }
  }
  return null;
}
