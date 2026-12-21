import { fileURLToPath } from "node:url";
import sharp, { type OverlayOptions } from "sharp";

import { OG_HEIGHT, OG_WIDTH } from "./og-png";

const fontfile = fileURLToPath(new URL("../assets/social-card/DejaVuSans.ttf", import.meta.url));
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export type InviteCardArtwork = { name: string; avatar: Uint8Array | null; banner: Uint8Array | null };

export function inviteDisplayName(name: string) {
  // Prevent controls, excessive layout work, or an inadvertently copied chat
  // credential in a group title from appearing on the anonymous asset URL.
  const plain = name.toWellFormed().slice(0, 2048).replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ")
    .replace(/[a-f0-9]{48}/giu, " ").replace(/\s+/gu, " ").trim();
  let result = "";
  let count = 0;
  for (const { segment } of segmenter.segment(plain)) {
    if (count++ === 64) return result.trimEnd() + "…";
    result += segment;
  }
  return result;
}

function markup(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Only the app's normalized DB-backed WebP bytes are accepted. Do not fetch
// a legacy avatar URL/S3 URL or turn a caller's string into an image source.
async function fitImage(value: Uint8Array | null, width: number, height: number) {
  if (!value || value.length < 16 || value.length > 256 * 1024) return null;
  const bytes = Buffer.from(value);
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") return null;
  try {
    const source = sharp(bytes, { limitInputPixels: 768_000, failOn: "warning", animated: false });
    const info = await source.metadata();
    if (info.format !== "webp" || (info.pages ?? 1) !== 1) return null;
    return await source.resize(width, height, { fit: "cover" }).png().toBuffer();
  } catch {
    return null;
  }
}

const PRESSED_BLUE = [122, 200, 237] as const;
const PLATE = [13, 30, 48] as const;
const PAPER = [236, 245, 251] as const;
type Rgb = readonly [number, number, number];

function roundedTile(width: number, height: number, radius: number, color: Rgb) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dx = Math.max(radius - px, px - (width - radius), 0);
      const dy = Math.max(radius - py, py - (height - radius), 0);
      const offset = (y * width + x) * 4;
      data[offset] = color[0];
      data[offset + 1] = color[1];
      data[offset + 2] = color[2];
      data[offset + 3] = 255 * Math.max(0, Math.min(1, radius + 0.5 - Math.hypot(dx, dy)));
    }
  }
  return { input: data, raw: { width, height, channels: 4 as const } };
}

function label(left: number, top: number, width: number, height: number, font: string, value: string, color = "#f5faff"): OverlayOptions {
  return { left, top, input: { text: {
    text: `<span foreground="${color}">${markup(value)}</span>`,
    font: `DejaVu Sans ${font}`, fontfile, rgba: true, width, height, wrap: "word-char",
  } } };
}

function fallbackBanner(width: number, height: number): OverlayOptions {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const light = Math.max(0, 1 - Math.hypot((u - 0.78) * 1.15, (v - 0.28) * 0.72));
      const ray = u + 0.28 * v;
      const ridge = ray > 0.6 && ray < 0.65 ? 8 : ray > 0.76 && ray < 0.77 ? 18 : 0;
      const index = (y * width + x) * 3;
      pixels[index] = 10 + light * 16 + ridge;
      pixels[index + 1] = 29 + light * 54 + ridge;
      pixels[index + 2] = 52 + light * 65 + ridge;
    }
  }
  return { input: pixels, raw: { width, height, channels: 3 }, left: 0, top: 0 };
}

async function avatarLayers(avatar: Buffer | null, title: string, left: number, top: number, size: number): Promise<OverlayOptions[]> {
  const inset = 7;
  const dimension = size - 2 * inset;
  const mask = roundedTile(dimension, dimension, Math.round(dimension * 0.19), PAPER);
  const layers: OverlayOptions[] = [
    { ...roundedTile(size, size, Math.round(size * 0.2), PLATE), left, top },
    { ...mask, left: left + inset, top: top + inset },
  ];
  if (avatar) {
    // Match the frame shape without importing SVG or interpreting media markup.
    const insetPng = await sharp(avatar).ensureAlpha().composite([{ ...mask, blend: "dest-in" }]).png().toBuffer();
    layers.push({ input: insetPng, left: left + inset, top: top + inset });
  } else {
    const initial = Array.from(segmenter.segment(title)).find(({ segment }) => /[\p{L}\p{N}]/u.test(segment))?.segment ?? "i";
    layers.push(label(left + inset + 12, top + inset + 12, dimension - 24, dimension - 24, "Bold 76", initial, "#204b68"));
  }
  return layers;
}

export const INVITE_HERO_WIDTH = 1096;
export const INVITE_HERO_HEIGHT = 324;
const heroAvatarSize = 142;

/** Artwork only: the landing page renders the name once as accessible HTML. */
export async function renderInviteHeroPng(art: InviteCardArtwork) {
  const [avatar, banner] = await Promise.all([
    fitImage(art.avatar, heroAvatarSize - 14, heroAvatarSize - 14),
    fitImage(art.banner, INVITE_HERO_WIDTH, INVITE_HERO_HEIGHT),
  ]);
  const layers: OverlayOptions[] = [
    banner ? { input: banner, left: 0, top: 0 } : fallbackBanner(INVITE_HERO_WIDTH, INVITE_HERO_HEIGHT),
    ...await avatarLayers(avatar, inviteDisplayName(art.name), 40, 150, heroAvatarSize),
  ];
  return sharp({ create: { width: INVITE_HERO_WIDTH, height: INVITE_HERO_HEIGHT, channels: 3, background: "#132845" } })
    .composite(layers).png({ compressionLevel: 6 }).toBuffer();
}

/** The opt-in share card contains only the supplied art, name, and site mark. */
export async function renderInviteCardPng(art: InviteCardArtwork) {
  const bannerHeight = 394;
  const avatarSize = 164;
  const [avatar, banner] = await Promise.all([
    fitImage(art.avatar, avatarSize - 14, avatarSize - 14),
    fitImage(art.banner, OG_WIDTH, bannerHeight),
  ]);
  const title = inviteDisplayName(art.name) || "incommon.";
  const layers: OverlayOptions[] = [
    banner ? { input: banner, left: 0, top: 0 } : fallbackBanner(OG_WIDTH, bannerHeight),
    { ...roundedTile(151, 43, 13, PLATE), left: 52, top: 36 },
    label(67, 45, 122, 26, "Bold 19", "incommon.", "#edf6fd"),
    ...await avatarLayers(avatar, title, 52, 318, avatarSize),
    label(247, 424, 902, 137, "Bold 66", title),
    { ...roundedTile(70, 5, 2, PRESSED_BLUE), left: 52, top: 552 },
  ];
  return sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: "#0d1e30" } })
    .composite(layers).png({ compressionLevel: 6 }).toBuffer();
}
