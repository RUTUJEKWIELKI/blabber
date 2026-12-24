import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp, { type OverlayOptions } from "sharp";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const OG_MIME = "image/png";
// Public image URLs carry a fixed design revision, never user or request data.
export const OG_IMAGE_REVISION = "2";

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
  const text = value.slice(0, 2048).toWellFormed().replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ").replace(/\s+/gu, " ").trim();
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
type Card = { kind?: Kind; heading: string; subheading?: string; body?: string; tagline: string; caption?: string };
const color = {
  ground: "#0B1725",
  frame: "#2B4358",
  panel: "#11253A",
  tile: "#18364C",
  tileEdge: "#36586F",
  ink: "#F5F1E8",
  soft: "#BED0DF",
  accent: "#79DDF5",
  accentDark: "#294B61",
} as const;

const rgb = (hex: string) => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));

const box = (left: number, top: number, width: number, height: number, background: string, radius = 0): OverlayOptions => {
  if (!radius) return { left, top, input: { create: { width, height, channels: 4, background } } };
  const rgba = rgb(background);
  const input = Buffer.alloc(width * height * 4);
  // Fixed-sized rounded raster masks; output never uses SVG or remote assets.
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

function ring(left: number, top: number, dimension: number, stroke: number, fill: string): OverlayOptions {
  const rgba = rgb(fill);
  const input = Buffer.alloc(dimension * dimension * 4);
  const center = dimension / 2;
  const radius = center - stroke / 2 - 1;
  for (let y = 0; y < dimension; y++) {
    for (let x = 0; x < dimension; x++) {
      const edge = Math.abs(Math.hypot(x + 0.5 - center, y + 0.5 - center) - radius);
      const alpha = Math.max(0, Math.min(1, stroke / 2 + 0.5 - edge));
      const k = (y * dimension + x) * 4;
      input[k] = rgba[0]!;
      input[k + 1] = rgba[1]!;
      input[k + 2] = rgba[2]!;
      input[k + 3] = Math.round(alpha * 255);
    }
  }
  return { left, top, input, raw: { width: dimension, height: dimension, channels: 4 } };
}

// One visual system: restrained ink frame, electric accent and warm editorial
// text. The illustrations are branded geometric raster shapes, not a stock
// anonymous avatar or markup passed to a renderer.
const template = [
  box(26, 26, 1148, 578, color.frame, 26),
  box(28, 28, 1144, 574, color.panel, 24),
  box(64, 70, 9, 28, color.accent, 4),
  box(1098, 84, 38, 4, color.accent, 2),
];

const profileDecor = [
  box(854, 128, 282, 362, color.tileEdge, 24),
  box(856, 130, 278, 358, color.tile, 22),
  // An ownable typographic nameplate: intersecting orbit lines make an
  // initials-only card feel deliberate rather than a broken image placeholder.
  ring(872, 146, 174, 2, color.tileEdge),
  ring(923, 238, 195, 3, color.tileEdge),
  box(880, 155, 32, 4, color.accent, 2),
  box(1089, 446, 20, 20, color.accent, 10),
];
const discoveryDecor = [
  box(854, 128, 282, 362, color.tileEdge, 24),
  box(856, 130, 278, 358, color.tile, 22),
  ring(876, 176, 202, 3, color.tileEdge),
  ring(905, 222, 194, 8, color.accent),
  ring(876, 184, 176, 8, color.soft),
  box(1008, 298, 20, 20, color.ink, 10),
  box(880, 445, 32, 4, color.accent, 2),
];

const postAvatar = [
  box(64, 140, 87, 87, color.tileEdge, 19),
  box(66, 142, 83, 83, color.tile, 17),
];

type RasterLabel = { input: Buffer; height: number; width: number };
async function renderText(value: string, width: number, height: number, size: number, foreground: string,
  bold = false, align: "left" | "centre" | "right" = "left"): Promise<RasterLabel | null> {
  if (!value) return null;
  const text = {
    text: `<span foreground="${foreground}">${markup(value)}</span>`,
    font: `DejaVu Sans ${bold ? "Bold " : ""}${size}`, fontfile, rgba: true, width, align, wrap: "word-char" as const,
  };
  // Short copy stays consistent in size. Fit long international copy inside
  // its allotted region, never letting text overlap adjacent card sections.
  const natural = await sharp({ text }).png().toBuffer({ resolveWithObject: true });
  const result = natural.info.height <= height ? natural
    : await sharp({ text: { ...text, height } }).png().toBuffer({ resolveWithObject: true });
  return { input: result.data, height: result.info.height, width: result.info.width };
}

function at(text: RasterLabel | null, left: number, top: number): OverlayOptions[] {
  return text ? [{ input: text.input, left, top }] : [];
}

function centered(text: RasterLabel | null, left: number, top: number, width: number, height: number): OverlayOptions[] {
  return text ? at(text, left + Math.floor((width - text.width) / 2), top + Math.floor((height - text.height) / 2)) : [];
}

function initials(heading: string) {
  const words = heading.split(/\s+/u).filter(Boolean).slice(0, 2);
  return words.map(word => {
    const letter = Array.from(segmenter.segment(word)).find(({ segment }) => /[\p{L}\p{N}]/u.test(segment))?.segment ?? "";
    return Array.from(segmenter.segment(letter.toUpperCase()))[0]?.segment ?? "";
  }).join("") || "i";
}

let staticBrand: Promise<(RasterLabel | null)[]> | undefined;
function brandLabels() {
  staticBrand ??= Promise.all([
    renderText("incommon.", 310, 45, 31, color.ink, true),
    renderText("incommon.rocks", 252, 38, 25, color.accent, true, "right"),
  ]).catch((error: unknown) => {
    staticBrand = undefined;
    throw error;
  });
  return staticBrand;
}

async function chrome(tagline: string) {
  const [[brand, domain], footer] = await Promise.all([
    brandLabels(), renderText(tagline, 770, 47, 26, color.soft),
  ]);
  return [
    ...template, ...at(brand ?? null, 85, 67), box(64, 519, 1072, 1, color.frame),
    ...at(footer, 64, 520 + Math.floor((82 - (footer?.height ?? 0)) / 2)),
    ...at(domain ?? null, 884, 520 + Math.floor((82 - (domain?.height ?? 0)) / 2)),
  ];
}

async function editorial(kind: "profile" | "discover", heading: string, subtitle: string, body: string, caption: string): Promise<OverlayOptions[]> {
  const [title, sub, description, meta, monogram] = await Promise.all([
    renderText(heading, 754, caption ? 119 : 145, kind === "profile" ? 70 : 78, color.ink, true),
    renderText(subtitle, 754, 43, 31, color.accent, true),
    renderText(body, 742, caption ? 122 : 160, 37, color.soft),
    renderText(caption, 742, 35, 25, color.accent, true),
    kind === "profile" ? renderText(initials(heading), 236, 148, 112, color.ink, true, "centre") : Promise.resolve(null),
  ]);
  const blocks = [title, sub, description, meta].filter(text => text !== null);
  const gap = caption ? 13 : 17;
  const total = blocks.reduce((sum, text) => sum + text.height, 0) + gap * Math.max(0, blocks.length - 1);
  let y = 128 + Math.max(0, Math.floor((362 - total) / 2));
  const content = blocks.flatMap(text => {
    const layer = at(text, 64, y);
    y += text.height + gap;
    return layer;
  });
  return [
    ...(kind === "profile" ? profileDecor : discoveryDecor),
    ...centered(monogram, 856, 130, 278, 358),
    ...content,
  ];
}

async function post(heading: string, subtitle: string, body: string, caption: string): Promise<OverlayOptions[]> {
  // Text posts lead with the actual excerpt rather than the profile layout.
  // Media-only posts still show the public author's identity, never substitute
  // fabricated content or turn attachment URLs into rendered images.
  if (!body) return editorial("discover", heading, subtitle, "", caption);
  const [author, handle, excerpt, meta, monogram] = await Promise.all([
    renderText(heading, 950, 66, 44, color.ink, true),
    renderText(subtitle, 950, 40, 30, color.accent),
    renderText(body, 1026, caption ? 207 : 251, 48, color.ink),
    renderText(caption, 1026, 35, 25, color.accent, true),
    renderText(initials(heading), 71, 66, 37, color.ink, true, "centre"),
  ]);
  const authorHeight = (author?.height ?? 0) + (handle ? 9 + handle.height : 0);
  const authorTop = 137 + Math.max(0, Math.floor((92 - authorHeight) / 2));
  const contentHeight = (excerpt?.height ?? 0) + (meta ? 18 + meta.height : 0);
  const contentTop = 258 + Math.max(0, Math.floor((251 - contentHeight) / 2));
  return [
    ...postAvatar,
    ...centered(monogram, 66, 142, 83, 83),
    ...at(author, 169, authorTop),
    ...at(handle, 169, authorTop + (author?.height ?? 0) + 9),
    box(64, contentTop, 5, Math.max(5, excerpt?.height ?? 0), color.accent, 2),
    ...at(excerpt, 90, contentTop),
    ...at(meta, 90, contentTop + (excerpt?.height ?? 0) + 18),
  ];
}

function encode(layers: OverlayOptions[]) {
  return sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: color.ground } })
    .composite(layers)
    .png({ compressionLevel: 6, palette: true })
    .toBuffer();
}

export async function drawOgPng(input: Card): Promise<Buffer> {
  const kind = input.kind ?? "discover";
  const heading = cropText(input.heading, 72) || "incommon.";
  const subtitle = cropText(input.subheading ?? "", 48);
  const excerpt = cropText(input.body ?? "", 207);
  const tagline = cropText(input.tagline, 100);
  const caption = cropText(input.caption ?? "", 96);
  const [frame, content] = await Promise.all([
    chrome(tagline),
    kind === "post" ? post(heading, subtitle, excerpt, caption) : editorial(kind, heading, subtitle, excerpt, caption),
  ]);
  return encode([...frame, ...content]);
}

/** Deterministic, locale-neutral source for the checked-in generic OG PNG.
 * Keeping the fallback independent of requests avoids overload-time rendering. */
export async function drawDefaultOgPng() {
  const [wordmark, domain] = await Promise.all([
    renderText("incommon.", 760, 165, 108, color.ink, true),
    renderText("incommon.rocks", 760, 58, 38, color.accent),
  ]);
  return encode([
    ...template, ...discoveryDecor,
    ...at(wordmark, 64, 248), ...at(domain, 64, 388),
  ]);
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
