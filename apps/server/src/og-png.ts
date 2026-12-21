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

type Card = { heading: string; subheading?: string; body?: string; tagline: string };

export function drawOgPng(input: Card): Promise<Buffer> {
  const box = (left: number, top: number, width: number, height: number, background: string): OverlayOptions => ({
    left, top, input: { create: { width, height, channels: 4, background } },
  });
  const label = (left: number, top: number, width: number, height: number, size: number, color: string, value: string): OverlayOptions => ({
    left, top,
    input: { text: {
      text: `<span foreground="${color}">${markup(value)}</span>`,
      font: `DejaVu Sans ${size}`, fontfile, rgba: true, width, height, wrap: "word-char",
    } },
  });

  const heading = cropText(input.heading, 72) || "incommon";
  const subtitle = cropText(input.subheading ?? "", 42);
  const excerpt = cropText(input.body ?? "", 218);
  const tagline = cropText(input.tagline, 100);
  const layers: OverlayOptions[] = [
    box(0, 0, OG_WIDTH, 10, "#149CE1"),
    box(42, 42, 1116, 546, "#FFFFFF"),
    box(74, 73, 90, 8, "#149CE1"),
    box(74, 160, 1052, 1, "#D5E4F0"),
    box(74, 513, 1052, 1, "#D5E4F0"),
    box(74, 542, 8, 24, "#149CE1"),
    // A compact geometric mark, composed of flat pixels, not SVG.
    box(1032, 68, 96, 65, "#E4F4FE"),
    box(1050, 84, 55, 6, "#0874B1"),
    box(1050, 100, 34, 6, "#0874B1"),
    label(74, 99, 360, 40, 35, "#102436", "incommon."),
    label(74, 192, 1052, 72, 54, "#102436", heading),
  ];
  if (subtitle) layers.push(label(74, 279, 1052, 40, 26, "#0874B1", subtitle));
  if (excerpt) layers.push(label(74, subtitle ? 339 : 295, 1018, subtitle ? 142 : 184, 34, "#1F3B54", excerpt));
  if (tagline) layers.push(label(96, 542, 1000, 27, 24, "#344F65", tagline));
  return sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: "#DDECF8" } })
    .composite(layers)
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
