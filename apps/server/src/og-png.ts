import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp, { type OverlayOptions } from "sharp";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const OG_MIME = "image/png";

const fontfile = fileURLToPath(new URL("../assets/social-card/DejaVuSans.ttf", import.meta.url));
const fallback = new URL("../assets/social-card/default.png", import.meta.url);
let defaultCard: Promise<Buffer> | undefined;
export function defaultOgPng() {
  defaultCard ??= readFile(fallback).catch((error: unknown) => {
    defaultCard = undefined;
    throw error;
  });
  return defaultCard;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function cropText(value: string, limit: number) {
  // Bound layout cost even for a long sequence of combining marks. Keep markup
  // delimiters inert and never pass user content to SVG, filesystem or URL APIs.
  const text = value.toWellFormed().slice(0, 2048).replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ").replace(/\s+/gu, " ").trim();
  let clipped = "";
  let length = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (length++ === limit) return clipped.trimEnd() + "…";
    clipped += segment;
  }
  return clipped;
}

function markup(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

type Kind = "post" | "profile" | "discover";
type Card = { kind?: Kind; heading: string; subheading?: string; body?: string; tagline: string };
const palette = {
  post: { backdrop: "#F4ECD9", paper: "#FFFDF6", ink: "#1C2838", muted: "#4F5D6A", accent: "#AD3F27", tile: "#F7E5D4", rule: "#DACAB7" },
  profile: { backdrop: "#E4F0EC", paper: "#FAFFFC", ink: "#132F32", muted: "#4A5D60", accent: "#087265", tile: "#D9EFE8", rule: "#BDD9D1" },
  discover: { backdrop: "#DFEAF4", paper: "#F8FCFF", ink: "#152D43", muted: "#475F74", accent: "#0863A5", tile: "#DDEFFD", rule: "#C2D8EA" },
} as const;

const box = (left: number, top: number, width: number, height: number, background: string, radius = 0): OverlayOptions => {
  if (!radius) return { left, top, input: { create: { width, height, channels: 4, background } } };
  const rgba = [1, 3, 5].map(i => Number.parseInt(background.slice(i, i + 2), 16));
  const input = Buffer.alloc(width * height * 4);
  // Precomputed-sized, rounded raster masks; output never uses SVG or remote assets.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dx = px - Math.max(radius, Math.min(px, width - radius));
      const dy = py - Math.max(radius, Math.min(py, height - radius));
      const alpha = Math.max(0, Math.min(1, radius + 0.5 - Math.hypot(dx, dy)));
      const k = (y * width + x) * 4;
      input[k] = rgba[0]!;
      input[k + 1] = rgba[1]!;
      input[k + 2] = rgba[2]!;
      input[k + 3] = Math.round(alpha * 255);
    }
  }
  return { left, top, input, raw: { width, height, channels: 4 } };
};

function stamp(kind: Kind, colors: (typeof palette)[Kind]): OverlayOptions[] {
  const tile = box(1002, 75, 120, 120, colors.tile, 27);
  if (kind === "profile") return [
    tile, box(1045, 96, 34, 34, colors.accent, 17), box(1028, 139, 68, 34, colors.accent, 17),
  ];
  if (kind === "post") return [
    tile, box(1028, 100, 68, 48, colors.accent, 13), box(1040, 140, 13, 19, colors.accent, 5),
    box(1041, 115, 42, 4, colors.paper, 2), box(1041, 126, 28, 4, colors.paper, 2),
  ];
  return [
    tile, box(1029, 102, 66, 66, colors.accent, 32), box(1035, 108, 54, 54, colors.tile, 27),
    box(1059, 118, 6, 34, colors.accent, 3), box(1045, 132, 34, 6, colors.accent, 3),
  ];
}

const frames = Object.fromEntries((Object.keys(palette) as Kind[]).map(kind => {
  const colors = palette[kind];
  return [kind, [
    box(31, 31, 1138, 568, colors.paper, 33),
    box(65, 81, 33, 5, colors.accent, 2),
    box(76, 528, 1046, 1, colors.rule),
    box(79, 554, 11, 11, colors.accent, 6),
    ...stamp(kind, colors),
  ]];
})) as Record<Kind, OverlayOptions[]>;

async function label(left: number, top: number, width: number, height: number, size: number, color: string, value: string): Promise<OverlayOptions | null> {
  if (!value) return null;
  const text = {
    text: `<span foreground="${color}">${markup(value)}</span>`,
    font: `DejaVu Sans ${size}`, fontfile, rgba: true, width, wrap: "word-char" as const,
  };
  // Short copy stays the same size across cards. Fit only genuinely
  // long copy, avoiding an auto-stretched one-word label or clipped lines.
  const rendered = await sharp({ text }).png().toBuffer({ resolveWithObject: true });
  const input = rendered.info.height <= height ? rendered.data
    : await sharp({ text: { ...text, height } }).png().toBuffer();
  return { left, top, input };
}

export async function drawOgPng(input: Card): Promise<Buffer> {
  const kind = input.kind ?? "discover";
  const colors = palette[kind];
  const heading = cropText(input.heading, 72) || "incommon";
  const subtitle = cropText(input.subheading ?? "", 48);
  const excerpt = cropText(input.body ?? "", 207);
  const tagline = cropText(input.tagline, 100);
  const text = await Promise.all([
    label(76, 101, 380, 39, 31, colors.ink, "incommon."),
    label(76, 190, 912, 128, 62, colors.ink, heading),
    label(80, 326, 1040, 42, 28, colors.accent, subtitle),
    label(80, subtitle ? 384 : 347, 1025, subtitle ? 126 : 156, kind === "post" ? 37 : 34, colors.ink, excerpt),
    label(104, 549, 1000, 36, 24, colors.muted, tagline),
  ]);
  return sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: colors.backdrop } })
    .composite([...frames[kind], ...text.filter(layer => layer !== null)])
    .png({ compressionLevel: 6, palette: true })
    .toBuffer();
}

// An image crawler can fan out requests. Limit concurrent native renders;
// each route must still check live visibility before calling this function.
// An unavailable renderer never causes a remote image load or an SVG fallback.
let activeRenders = 0;
export async function renderOgPng(input: Card): Promise<Buffer> {
  if (activeRenders >= 4) return defaultOgPng();
  activeRenders++;
  try {
    return await drawOgPng(input);
  } catch {
    return await defaultOgPng();
  } finally {
    activeRenders--;
  }
}
