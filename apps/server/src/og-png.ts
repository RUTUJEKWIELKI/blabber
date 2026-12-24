import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp, { type OverlayOptions } from "sharp";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const OG_MIME = "image/png";
// Public image URLs carry a fixed design revision, never user or request data.
export const OG_IMAGE_REVISION = "3";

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
type PostMetrics = { likes?: string; replies?: string; reposts?: string };
type Card = {
  kind?: Kind; heading: string; subheading?: string; body?: string; tagline: string; caption?: string;
  // Only owned, previously authorized first-party raster bytes. Never URLs,
  // filesystem paths, SVG, remote markup or unverified aggregate counts.
  avatar?: Buffer;
  media?: Buffer;
  metrics?: PostMetrics;
};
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
  box(64, 128, 96, 96, color.tileEdge, 48),
  box(66, 130, 92, 92, color.tile, 46),
];

const pngSignature=Buffer.from("89504e470d0a1a0a","hex");
function rasterFormat(bytes: Buffer) {
  if(bytes.length>=8&&bytes.subarray(0,8).equals(pngSignature))return "png";
  if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return "jpeg";
  if(bytes.length>=12&&bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WEBP")return "webp";
  return null;
}

/** Decode only bounded static, recognized raster formats. A bad or absent
 * image simply leaves the author's monogram / text layout; no remote image
 * request, SVG input or generic-card loss of content. */
async function localRaster(bytes: Buffer | undefined, width: number, height: number, radius: number, cover: boolean) {
  const maxBytes=cover?1024*1024:2*1024*1024;
  if(!Buffer.isBuffer(bytes)||bytes.length===0||bytes.length>maxBytes)return null;
  const format=rasterFormat(bytes);
  if(!format)return null;
  try {
    const source=sharp(bytes,{limitInputPixels:8_000_000,failOn:"error",animated:false});
    const info=await source.metadata();
    if(info.format!==format||!info.width||!info.height||(info.pages??1)!==1)return null;
    const {data,info:out}=await source.rotate().resize(width,height,{
      fit:cover?"cover":"contain",position:"centre",background:color.tile,
    }).toColourspace("srgb").ensureAlpha().raw().toBuffer({resolveWithObject:true});
    if(out.width!==width||out.height!==height||out.channels!==4)return null;
    // Clip antialiased rounded raster bounds without an SVG mask.
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const dx=x+0.5-Math.max(radius,Math.min(x+0.5,width-radius));
      const dy=y+0.5-Math.max(radius,Math.min(y+0.5,height-radius));
      const alpha=Math.max(0,Math.min(1,radius+0.5-Math.hypot(dx,dy)));
      const k=(y*width+x)*4+3;
      data[k]=Math.round(data[k]!*alpha);
    }
    return {input:data,raw:{width,height,channels:4 as const}};
  }catch{return null;}
}

type MetricIcon = "likes" | "replies" | "reposts";
type Point = readonly [number, number];
type Segment = readonly [Point, Point];

// These are the exact 24-unit centerline shapes used by the web post action
// rail: Lucide Heart/Repeat2 (lucide-react 1.94.0, ISC; notice in
// assets/social-card/Lucide.LICENSE), and the native custom conversation
// outline in apps/web/src/components/post-card.tsx. Do not generate or parse
// SVG here; sample the fixed numeric strokes directly into RGBA pixels.
function arc(from:Point,to:Point,radius:number,sweep:boolean):Point[] {
  const dx=to[0]-from[0],dy=to[1]-from[1],distance=Math.hypot(dx,dy);
  const midX=(from[0]+to[0])/2,midY=(from[1]+to[1])/2;
  const offset=Math.sqrt(Math.max(0,radius*radius-distance*distance/4));
  for(const sign of [-1,1]){
    const cx=midX-sign*dy/distance*offset,cy=midY+sign*dx/distance*offset;
    const start=Math.atan2(from[1]-cy,from[0]-cx),end=Math.atan2(to[1]-cy,to[0]-cx);
    let delta=end-start;
    if(sweep&&delta<0)delta+=Math.PI*2;
    if(!sweep&&delta>0)delta-=Math.PI*2;
    if(Math.abs(delta)>Math.PI+1e-6)continue; // all source arcs are small arcs
    const steps=Math.max(2,Math.ceil(Math.abs(delta)*16));
    return Array.from({length:steps},(_,i):Point=>{
      if(i===steps-1)return to;
      const angle=start+delta*(i+1)/steps;
      return [cx+radius*Math.cos(angle),cy+radius*Math.sin(angle)];
    });
  }
  return [to];
}
function cubic(from:Point,a:Point,b:Point,to:Point):Point[]{
  return Array.from({length:32},(_,i):Point=>{
    const t=(i+1)/32,q=1-t;
    const value=(n:0|1)=>q*q*q*from[n]+3*q*q*t*a[n]+3*q*t*t*b[n]+t*t*t*to[n];
    return [value(0),value(1)];
  });
}
function lines(...paths:Point[][]):Segment[]{
  return paths.flatMap(path=>path.slice(1).map((point,i):Segment=>[path[i]!,point]));
}
const metricGeometry:Record<MetricIcon,{segments:Segment[];stroke:number}>={
  likes:{stroke:1.8,segments:lines([
    [2,9.5],
    ...arc([2,9.5],[11.591,5.824],5.5,true),
    ...arc([11.591,5.824],[12.409,5.824],.56,false),
    ...arc([12.409,5.824],[22,9.5],5.49,true),
    ...cubic([22,9.5],[22,11.79],[20.5,13.5],[19,15]),
    [13.508,20.313],
    ...arc([13.508,20.313],[10.508,20.332],2,true),
    [5,15],
    ...cubic([5,15],[3.5,13.5],[2,11.8],[2,9.5]),
  ])},
  replies:{stroke:1.7,segments:lines([
    [5.5,4.5],[17.5,4.5],
    ...arc([17.5,4.5],[21,8],3.5,true),
    [21,14],...arc([21,14],[17.5,17.5],3.5,true),
    [10,17.5],[4,21],[4,16.9],
    ...arc([4,16.9],[2,13.7],3.5,true),
    [2,8],...arc([2,8],[5.5,4.5],3.5,true),
  ],[[7,9],[16,9]],[[7,13],[12,13]])},
  reposts:{stroke:1.8,segments:lines(
    [[2,9],[5,6],[8,9]],
    [[13,18],[7,18],...arc([7,18],[5,16],2,true),[5,6]],
    [[22,15],[19,18],[16,15]],
    [[11,6],[17,6],...arc([17,6],[19,8],2,true),[19,18]],
  )},
};
function distanceToLineSquared(x:number,y:number,from:Point,to:Point) {
  const dx=to[0]-from[0],dy=to[1]-from[1],length=dx*dx+dy*dy;
  const t=length?Math.max(0,Math.min(1,((x-from[0])*dx+(y-from[1])*dy)/length)):0;
  return (x-from[0]-t*dx)**2+(y-from[1]-t*dy)**2;
}
function makeMetricIcon(kind:MetricIcon):Buffer {
  const width=32,height=32,ink=rgb(color.soft);
  const {segments,stroke}=metricGeometry[kind],threshold=(stroke/2)**2;
  const input=Buffer.alloc(width*height*4);
  // Four-by-four subpixel coverage of the original round caps and joins.
  // Cache the fixed bitmap once; public crawler inputs cannot change geometry.
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    let hits=0;
    for(const sy of [.125,.375,.625,.875])for(const sx of [.125,.375,.625,.875]){
      const px=(x+sx)*24/32,py=(y+sy)*24/32;
      if(segments.some(([from,to])=>distanceToLineSquared(px,py,from,to)<=threshold))hits++;
    }
    const k=(y*width+x)*4;
    input[k]=ink[0]!;input[k+1]=ink[1]!;input[k+2]=ink[2]!;input[k+3]=Math.round(hits*255/16);
  }
  return input;
}
const metricBitmaps={likes:makeMetricIcon("likes"),replies:makeMetricIcon("replies"),reposts:makeMetricIcon("reposts")};
function metricIcon(kind:MetricIcon,left:number,top:number):OverlayOptions {
  return {left,top,input:metricBitmaps[kind],raw:{width:32,height:32,channels:4}};
}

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

async function post(heading: string, subtitle: string, body: string, caption: string, input: Card): Promise<OverlayOptions[]> {
  const hasBody=body.length>0;
  // A text-only card gives content the entire width. An authorized first-party
  // image earns a separate bounded well; use containment rather than cropping
  // away text or faces. A broken image does not affect the rest of the card.
  const mediaWidth=hasBody?410:682,mediaHeight=hasBody?232:342;
  const [avatar,media]=await Promise.all([
    localRaster(input.avatar,92,92,46,true),
    localRaster(input.media,mediaWidth,mediaHeight,16,false),
  ]);
  const photoOnly=!!media&&!hasBody;
  const bodyWidth=media&&hasBody?628:1072;
  const bodyCopy=media&&hasBody?cropText(body,164):body;
  const words=[...segmenter.segment(bodyCopy)].length;
  const bodySize=media&&hasBody?(words>95?38:44):words>160?42:words>80?48:54;
  const [author,handle,excerpt,monogram]=await Promise.all([
    renderText(heading,photoOnly?358:950,photoOnly?100:58,photoOnly?49:43,color.ink,true),
    renderText(subtitle,photoOnly?358:950,35,29,color.accent),
    renderText(bodyCopy,bodyWidth,216,bodySize,color.ink),
    avatar?Promise.resolve(null):renderText(initials(heading),76,70,42,color.ink,true,"centre"),
  ]);
  const authorHeight=(author?.height??0)+(handle?5+handle.height:0);
  const authorTop=photoOnly?258:128+Math.max(0,Math.floor((96-authorHeight)/2));
  const contentTop=238+Math.max(0,Math.floor((232-(excerpt?.height??0))/2));
  const imageX=hasBody?726:454, imageY=hasBody?238:128, authorX=photoOnly?64:178;
  const layers:OverlayOptions[]=[
    ...postAvatar,
    ...(avatar?[{...avatar,left:66,top:130}]:centered(monogram,66,130,92,92)),
    ...at(author,authorX,authorTop),
    ...at(handle,authorX,authorTop+(author?.height??0)+5),
    box(64,231,photoOnly?358:1072,1,color.frame),
    ...at(excerpt,64,contentTop),
    ...(media?[box(imageX,imageY,mediaWidth,mediaHeight,color.tile,16),{...media,left:imageX,top:imageY}]:[]),
  ];
  // Metrics are independent real public counts, including a real zero. Omit
  // unavailable fields rather than displaying fictional reactions/reposts.
  const metrics=(["likes","replies","reposts"] as const).flatMap(kind=>{
    const value=input.metrics?.[kind];
    if(typeof value!=="string"||value.length>60)return [];
    const count=value.replace(/[\p{Bidi_Control}]/gu,"").trim();
    // Public endpoint supplies localized decimal integers. Do not convert an
    // invalid/absent value to a fabricated zero or render arbitrary labels.
    return /\p{Nd}/u.test(count)&&/^[\p{Nd}\s.,\u066b\u066c'’]+$/u.test(count)?[{kind,value:cropText(count,18)}]:[];
  });
  const metricLabels=await Promise.all(metrics.map(({value})=>renderText(value,126,37,29,color.ink,true)));
  let metricX=64;
  for(let i=0;i<metrics.length;i++){
    const label=metricLabels[i];
    if(!label)continue;
    layers.push(metricIcon(metrics[i]!.kind,metricX,478),...at(label,metricX+42,476+Math.floor((37-label.height)/2)));
    metricX+=42+Math.max(34,label.width)+44;
  }
  const captionWidth=metrics.length?Math.max(0,1136-metricX-12):1072;
  const meta=captionWidth>=100?await renderText(caption,captionWidth,32,25,color.soft,false,metrics.length?"right":"left"):null;
  if(meta)layers.push(...at(meta,metrics.length?1136-meta.width:64,476+Math.floor((37-meta.height)/2)));
  return layers;
}

async function encode(layers: OverlayOptions[]) {
  let png=await sharp({ create: { width: OG_WIDTH, height: OG_HEIGHT, channels: 3, background: color.ground } })
    .composite(layers)
    .png({ compressionLevel: 6, palette: true })
    .toBuffer();
  // Busy photo pixels can defeat compression. Preserve geometry and legible
  // text, reducing photo color depth only when the crawler budget needs it.
  for(const colours of [128,64,32,16]) {
    if(png.length<200_000)break;
    png=await sharp(png).png({compressionLevel:9,palette:true,colours,dither:0}).toBuffer();
  }
  return png;
}

export async function drawOgPng(input: Card): Promise<Buffer> {
  const kind = input.kind ?? "discover";
  const heading = cropText(input.heading, 72) || "incommon.";
  const subtitle = cropText(input.subheading ?? "", 48);
  const excerpt = cropText(input.body ?? "", kind === "post" ? 280 : 207);
  const tagline = cropText(input.tagline, 100);
  const caption = cropText(input.caption ?? "", 96);
  const [frame, content] = await Promise.all([
    chrome(tagline),
    kind === "post" ? post(heading, subtitle, excerpt, caption, input) : editorial(kind, heading, subtitle, excerpt, caption),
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
