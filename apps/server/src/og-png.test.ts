import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { defaultOgPng, drawDefaultOgPng, drawOgPng, renderOgPng } from "./og-png";

async function raster(buffer: Buffer) {
  const { width, height, format } = await sharp(buffer).metadata();
  assert.deepEqual({ width, height, format }, { width: 1200, height: 630, format: "png" });
  assert.equal(buffer.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.ok(buffer.length < 200_000, "keep crawler image payloads bounded");
}

async function pixel(buffer: Buffer, left: number, top: number) {
  return (await sharp(buffer).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
}

test("all card variants share the ink frame and keep distinct visual layouts", async () => {
  const copy = { heading: "Alex Rivera", subheading: "@alex_r", body: "A public excerpt", caption: "2 posts", tagline: "Find your people." };
  const images = await Promise.all((["post", "profile", "discover"] as const).map(kind => drawOgPng({ kind, ...copy })));
  const generic = await defaultOgPng();
  const generated = await drawDefaultOgPng();
  for (const bytes of [...images, generic, generated]) {
    await raster(bytes);
    assert.equal(await pixel(bytes, 0, 0), "0b1725");
    assert.equal(await pixel(bytes, 37, 45), "11253a");
  }
  assert.equal(new Set([...images, generic].map(bytes => bytes.toString("base64"))).size, 4);
  // A new generic fallback must not retain the old pale silhouette theme.
  assert.equal(await pixel(generic, 68, 84), "79ddf5");
  assert.equal(await pixel(generated, 68, 84), "79ddf5");
});

test("profile monograms, visible copy and localized captions change the raster", async () => {
  const base = { kind: "profile" as const, heading: "Alex Rivera", subheading: "@alex", body: "Hello", tagline: "incommon." };
  const [first, differentName, caption, noBio] = await Promise.all([
    drawOgPng(base),
    drawOgPng({ ...base, heading: "Sam Morgan" }),
    drawOgPng({ ...base, caption: "3 wpisy · 12 obserwujących" }),
    drawOgPng({ ...base, body: "", caption: "3 wpisy" }),
  ]);
  assert.notDeepEqual(first, differentName);
  assert.notDeepEqual(first, caption);
  assert.notDeepEqual(caption, noBio);
  const monogram = async (buffer: Buffer) => sharp(buffer).extract({ left: 856, top: 130, width: 278, height: 358 }).png().toBuffer();
  assert.notDeepEqual(await monogram(first), await monogram(differentName));
});

test("long mixed-language and malformed input stays inside fixed raster bounds without interpreting markup", async () => {
  const odd = 'Żółw <span foreground="green">مرحبا</span> Друзі ' + "e\u0301".repeat(220) + "\ud800";
  for (const kind of ["post", "profile", "discover"] as const) {
    await raster(await drawOgPng({
      kind, heading: odd, subheading: odd, body: odd.repeat(20), caption: odd, tagline: odd,
    }));
  }
  const base = { heading: "A & B", tagline: "incommon.", kind: "profile" as const };
  assert.deepEqual(await drawOgPng(base), await drawOgPng({ ...base, heading: "\u202eA\n & B" }));
  assert.notDeepEqual(await drawOgPng({ ...base, heading: "<span foreground='red'>A & B</span>" }), await drawOgPng(base));
});

test("concurrent render overload yields a valid branded local fallback", async () => {
  const pictures = await Promise.all(Array.from({ length: 5 }, (_, i) =>
    renderOgPng({ kind: "post", heading: `Writer ${i}`, body: "Safe preview", tagline: "incommon." }),
  ));
  for (const picture of pictures) await raster(picture);
  assert.deepEqual(pictures[4], await defaultOgPng());
  assert.notDeepEqual(pictures[0], pictures[4]);
});

const samplePost = { kind:"post" as const,heading:"Alex Rivera",subheading:"@alex_r",
  body:"Actual public post text with a little room to breathe.",tagline:"Find your people." };
async function region(bytes:Buffer,left:number,top:number,width:number,height:number){
  return sharp(bytes).extract({left,top,width,height}).removeAlpha().raw().toBuffer();
}
function similar(a:Buffer,b:Buffer,message:string){
  assert.equal(a.length,b.length);
  let large=0;
  for(let i=0;i<a.length;i++) if(Math.abs(a[i]!-b[i]!)>18)large++;
  assert.ok(large/a.length<.004,message+": significant channel difference "+large/a.length);
}
async function solid(width:number,height:number,background:string){
  return sharp({create:{width,height,channels:3,background}}).png().toBuffer();
}

test("post card uses supplied public raster avatar in a circular mask but preserves author and excerpt",async()=>{
  const avatar=await solid(256,256,"#e47a22");
  const [withAvatar,initials]=await Promise.all([drawOgPng({...samplePost,avatar}),drawOgPng(samplePost)]);
  for(const image of [withAvatar,initials])await raster(image);
  assert.ok(!(await region(withAvatar,66,130,92,92)).equals(await region(initials,66,130,92,92)));
  assert.equal(await pixel(withAvatar,112,176),"e47a22","center uses actual supplied avatar color");
  assert.notEqual(await pixel(withAvatar,67,131),"e47a22","round corner never exposes square raster");
  similar(await region(withAvatar,178,128,950,99),await region(initials,178,128,950,99),"avatar changes no identity text");
  similar(await region(withAvatar,64,238,1072,232),await region(initials,64,238,1072,232),"avatar changes no post excerpt");
});

test("heart, replies and reposts are distinct real counts with zero support and no fabricated unavailable value",async()=>{
  const counts={likes:"124",replies:"18",reposts:"7"};
  const [present,changed,zero,absent,invalid]=await Promise.all([
    drawOgPng({...samplePost,metrics:counts}),
    drawOgPng({...samplePost,metrics:{...counts,likes:"125"}}),
    drawOgPng({...samplePost,metrics:{likes:"0",replies:"0"}}),
    drawOgPng(samplePost),
    drawOgPng({...samplePost,metrics:{likes:"not a count",replies:"NaN",reposts:""}}),
  ]);
  assert.ok(!(await region(present,64,475,1072,40)).equals(await region(changed,64,475,1072,40)));
  assert.ok(!(await region(zero,64,475,1072,40)).equals(await region(absent,64,475,1072,40)));
  assert.ok(invalid.equals(absent),"invalid counts produce no invented metrics");
  similar(await region(present,64,128,1072,330),await region(changed,64,128,1072,330),"count changes cannot change the actual post text/author");
  const heart=await region(present,64,478,32,32);
  let outline=0;
  for(let i=0;i<heart.length;i+=3)if(heart[i]!>130&&heart[i+1]!>150&&heart[i+2]!>170)outline++;
  assert.ok(outline>120&&outline<300,"actual normal-state outline, not a filled or missing-glyph heart");
  assert.equal(await pixel(present,80,492),"11253a","unpressed Heart interior is transparent");
});

test("authorized media appears as its own image well; text and media-only layouts use real bytes without substituting content",async()=>{
  const media=await solid(600,600,"#36cca2");
  const [text,imageOnly]=await Promise.all([
    drawOgPng({...samplePost,media,metrics:{likes:"15",replies:"3"}}),
    drawOgPng({...samplePost,body:"",media,metrics:{likes:"0"}}),
  ]);
  for(const image of [text,imageOnly])await raster(image);
  assert.equal(await pixel(text,930,354),"36cca2","combined post includes actual safe image");
  assert.equal(await pixel(imageOnly,795,299),"36cca2","media-only card emphasizes the actual image");
  assert.notEqual(await pixel(text,727,239),"36cca2","contained image preserves its complete original aspect");
  assert.ok(!text.equals(imageOnly));
});

test("invalid, oversized, animated/unrecognized and SVG image inputs do not erase or change the real text card",async()=>{
  const base={...samplePost,metrics:{likes:"27",replies:"4"}};
  const reference=await drawOgPng(base);
  const hostile=[
    Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><image href='file:///not-an-image'/></svg>"),
    Buffer.from("89504e470d0a1a0a00000000","hex"),
    Buffer.from("ffd8ff000000","hex"),
    Buffer.alloc(2*1024*1024+1, 0x11),
    Buffer.from("GIF89a000000"),
  ];
  for(const bytes of hostile){
    assert.ok((await drawOgPng({...base,avatar:bytes,media:bytes})).equals(reference),"invalid image leaves visible post unchanged");
  }
  // Raster decompression/decoded bounds are checked before resizing.
  const large=await solid(3000,3000,"#aabbcc");
  assert.ok((await drawOgPng({...base,avatar:large,media:large})).equals(reference),"over-pixel-bound raster leaves actual post unchanged");
});

test("long mixed locale counts and body stay bounded above metric and footer rows",async()=>{
  const sample={...samplePost,heading:"山田 花子 · Ρουτζεκ",subheading:"@hanako",body:"日本語の文章です。 한국어로도 글을 씁니다. नमस्ते दुनिया. مرحبًا بالأصدقاء. ".repeat(12),metrics:{likes:"٩٬٩٩٩",replies:"1 284",reposts:"0"},caption:"A publication detail"};
  const bytes=await drawOgPng(sample);
  await raster(bytes);
  const another=await drawOgPng({...sample,body:"Short text"});
  similar(await region(bytes,0,520,1200,110),await region(another,0,520,1200,110),"long body does not enter footer");
  similar(await region(bytes,64,474,1072,42),await region(another,64,474,1072,42),"long body does not enter actual metric row");
});

test("high-entropy owned media remains under the crawler PNG byte budget",async()=>{
 const width=700,height=350,raw=Buffer.alloc(width*height*3);
 // Seeded synthetic pixels are deliberately harder to compress than most
 // photographs. Never use any external or private image fixture.
 let n=1234567;for(let i=0;i<raw.length;i++){n=(Math.imul(n,1664525)+1013904223)|0;raw[i]=n>>>24;}
 const media=await sharp(raw,{raw:{width,height,channels:3}}).png().toBuffer();
 const bytes=await drawOgPng({...samplePost,body:"",media,metrics:{likes:"132",replies:"5"}});
 await raster(bytes);
});
