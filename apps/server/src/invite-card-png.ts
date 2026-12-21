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

export const INVITE_HERO_WIDTH = 1096;
export const INVITE_HERO_HEIGHT = 324;

/** Artwork only: the landing page renders the name once as accessible HTML. */
export async function renderInviteHeroPng(art: InviteCardArtwork) {
  const [avatar, banner] = await Promise.all([
    fitImage(art.avatar, 128, 128),
    fitImage(art.banner, INVITE_HERO_WIDTH, INVITE_HERO_HEIGHT),
  ]);
  const layers: OverlayOptions[] = banner ? [{ input: banner, left: 0, top: 0 }] : [
    { left: 678, top: 0, input: { create: { width: 418, height: 324, channels: 4, background: "#203b61" } } },
    { left: 887, top: 0, input: { create: { width: 209, height: 324, channels: 4, background: "#2c527c" } } },
  ];
  if (avatar) layers.push(
    { left: 40, top: 150, input: { create: { width: 140, height: 140, channels: 4, background: "#f1f5fb" } } },
    { input: avatar, left: 46, top: 156 },
  );
  return sharp({ create: { width: INVITE_HERO_WIDTH, height: INVITE_HERO_HEIGHT, channels: 3, background: "#132845" } })
    .composite(layers).png({ compressionLevel: 6, palette: true }).toBuffer();
}

export async function renderInviteCardPng(art: InviteCardArtwork, subtitle: string) {
  const [avatar, banner] = await Promise.all([fitImage(art.avatar, 128, 128), fitImage(art.banner, 1096, 324)]);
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
  const title = inviteDisplayName(art.name);
  const layers: OverlayOptions[] = [
    box(28, 28, 1144, 574, "#faf6ee"),
    box(52, 52, 1096, 324, "#badcf4"),
  ];
  if (banner) layers.push({ input: banner, left: 52, top: 52 });
  else layers.push(
    box(791, 52, 357, 324, "#a4cce9"), box(882, 52, 10, 324, "#dcebf6"),
    box(52, 141, 1096, 3, "#dcebf6"), box(52, 222, 1096, 3, "#dcebf6"),
  );
  if (avatar) layers.push(box(69, 300, 144, 144, "#faf6ee"), { input: avatar, left: 77, top: 308 });
  else layers.push(
    box(69, 300, 144, 144, "#faf6ee"), box(77, 308, 128, 128, "#18456a"),
    label(101, 368, 86, 24, 21, "#faf6ee", "incommon."),
  );
  layers.push(
    label(76, 459, 1039, 70, 52, "#182232", title || "incommon."),
    box(76, 544, 1045, 1, "#b0a99b"),
    label(76, 567, 850, 23, 19, "#445366", inviteDisplayName(subtitle)),
    label(980, 562, 143, 29, 23, "#18456a", "incommon."),
  );
  return sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: "#142132" } })
    .composite(layers).png({ compressionLevel: 6, palette: true }).toBuffer();
}
