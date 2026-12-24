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
