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

// A restrained, language-neutral visual system for raster share previews.
// Do not put translated interface text into artwork; Discord can choose the
// localized Open Graph title/description independently from this PNG.
const SKY = [121, 221, 245] as const;
const PALE_SKY = [190, 208, 223] as const;
const INK = [11, 23, 37] as const;
const PANEL = [17, 37, 58] as const;
const PAPER = [245, 241, 232] as const;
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

const tile = (left: number, top: number, width: number, height: number, radius: number, rgb: Rgb): OverlayOptions =>
  ({ ...roundedTile(width, height, radius, rgb), left, top });

function label(left: number, top: number, width: number, height: number, font: string, value: string, color = "#f5f1e8", align: "left" | "centre" = "left"): OverlayOptions {
  return { left, top, input: { text: {
    text: `<span foreground="${color}">${markup(value)}</span>`,
    font: `DejaVu Sans ${font}`, fontfile, rgba: true, width, height, wrap: "word-char", align,
  } } };
}

function wordmark(left: number, top: number, width: number, height: number, fontSize: number): OverlayOptions {
  return { left, top, input: { text: {
    text: `<span foreground="#f5f1e8">incommon</span><span foreground="#79ddf5">.</span>`,
    font: `DejaVu Sans Bold ${fontSize}`, fontfile, rgba: true, width, height, wrap: "none",
  } } };
}

/** A calm tonal fallback rather than pretending an invitation has supplied artwork. */
function fallbackBanner(width: number, height: number, left = 0, top = 0): OverlayOptions {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const glow = Math.max(0, 1 - Math.hypot((u - 0.78) * 1.35, (v - 0.34) * 0.84));
      const index = (y * width + x) * 3;
      pixels[index] = INK[0] + glow * 13;
      pixels[index + 1] = INK[1] + glow * 38;
      pixels[index + 2] = INK[2] + glow * 56;
    }
  }
  return { input: pixels, raw: { width, height, channels: 3 }, left, top };
}

async function roundedArtwork(image: Buffer | null, width: number, height: number, radius: number) {
  const mask = roundedTile(width, height, radius, PAPER);
  const png = image ?? await sharp({ create: { width, height, channels: 3, background: "#11253a" } })
    .composite([fallbackBanner(width, height)]).png().toBuffer();
  return sharp(png).ensureAlpha().composite([{ ...mask, blend: "dest-in" }]).png().toBuffer();
}

async function avatarLayers(avatar: Buffer | null, title: string, left: number, top: number, size: number): Promise<OverlayOptions[]> {
  const inset = 9;
  const dimension = size - 2 * inset;
  const radius = Math.round(dimension * 0.21);
  const mask = roundedTile(dimension, dimension, radius, PAPER);
  const layers: OverlayOptions[] = [
    tile(left + 3, top + 6, size, size, Math.round(size * .22), INK),
    tile(left, top, size, size, Math.round(size * .22), INK),
    tile(left + 5, top + 5, size - 10, size - 10, radius + 4, PALE_SKY),
    { ...mask, left: left + inset, top: top + inset },
  ];
  if (avatar) {
    const insetPng = await sharp(avatar).ensureAlpha().composite([{ ...mask, blend: "dest-in" }]).png().toBuffer();
    layers.push({ input: insetPng, left: left + inset, top: top + inset });
  } else {
    const initial = Array.from(segmenter.segment(title)).find(({ segment }) => /[\p{L}\p{N}]/u.test(segment))?.segment ?? "i";
    layers.push(label(left + inset + 18, top + inset + 17, dimension - 36, dimension - 34, "Bold 82", initial, "#18364c", "centre"));
  }
  return layers;
}

export const INVITE_HERO_WIDTH = 1096;
export const INVITE_HERO_HEIGHT = 324;
const heroAvatarSize = 186;

/** Artwork only: the landing page renders the name once as accessible HTML. */
export async function renderInviteHeroPng(art: InviteCardArtwork) {
  const [avatar, banner] = await Promise.all([
    fitImage(art.avatar, heroAvatarSize - 18, heroAvatarSize - 18),
    fitImage(art.banner, INVITE_HERO_WIDTH, INVITE_HERO_HEIGHT),
  ]);
  const layers: OverlayOptions[] = [
    banner ? { input: banner, left: 0, top: 0 } : fallbackBanner(INVITE_HERO_WIDTH, INVITE_HERO_HEIGHT),
    ...await avatarLayers(avatar, inviteDisplayName(art.name), 40, 112, heroAvatarSize),
  ];
  return sharp({ create: { width: INVITE_HERO_WIDTH, height: INVITE_HERO_HEIGHT, channels: 3, background: "#0b1725" } })
    .composite(layers).png({ compressionLevel: 8 }).toBuffer();
}

/** A single, opt-in name, the avatar, banner and restrained site wordmark. */
export async function renderInviteCardPng(art: InviteCardArtwork) {
  const bannerWidth = 1104, bannerHeight = 312, avatarSize = 168;
  const [avatar, banner] = await Promise.all([
    fitImage(art.avatar, avatarSize - 18, avatarSize - 18),
    fitImage(art.banner, bannerWidth, bannerHeight),
  ]);
  const title = inviteDisplayName(art.name) || "incommon.";
  const layers: OverlayOptions[] = [
    wordmark(52, 33, 180, 39, 26),
    tile(46, 94, bannerWidth + 4, bannerHeight + 4, 24, PANEL),
    { input: await roundedArtwork(banner, bannerWidth, bannerHeight, 22), left: 48, top: 96 },
    ...await avatarLayers(avatar, title, 72, 342, avatarSize),
    label(272, 436, 868, 128, "Bold 64", title),
  ];
  return sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: "#0b1725" } })
    .composite(layers).png({ compressionLevel: 8 }).toBuffer();
}

export type GenericInviteKind = "chat" | "beta" | "community";

/** Generic cards contain no user or language-specific text. */
export async function renderGenericInviteCardPng(kind: GenericInviteKind) {
  const circle = (left: number, top: number, size: number, color: Rgb) => tile(left, top, size, size, size / 2, color);
  const layers: OverlayOptions[] = [
    wordmark(76, 254, 478, 91, 67),
    tile(700, 100, 424, 430, 52, PANEL),
  ];
  if (kind === "chat") {
    // Two recognizable speech bubbles; no pretend message lines or ornaments.
    layers.push(tile(752, 176, 266, 158, 34, PALE_SKY),
      tile(777, 310, 35, 44, 13, PALE_SKY),
      tile(880, 290, 180, 122, 29, PANEL), tile(886, 296, 168, 110, 26, SKY),
      tile(1014, 391, 24, 32, 10, SKY));
  } else if (kind === "beta") {
    // A doorway expresses admission. The handle is part of the icon.
    layers.push(tile(803, 158, 218, 314, 28, PALE_SKY),
      tile(818, 173, 188, 284, 20, PANEL),
      tile(818, 173, 128, 284, 20, SKY), circle(917, 308, 14, INK));
  } else {
    // Three recognizable people, with one centered in the foreground.
    layers.push(circle(763, 227, 76, PALE_SKY), tile(734, 317, 134, 91, 36, PALE_SKY),
      circle(985, 227, 76, PALE_SKY), tile(956, 317, 134, 91, 36, PALE_SKY),
      circle(864, 178, 96, SKY),
      tile(830, 285, 164, 151, 48, PANEL), tile(840, 295, 144, 131, 40, SKY));
  }
  return sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: "#0b1725" } })
    .composite(layers).png({ compressionLevel: 9 }).toBuffer();
}
