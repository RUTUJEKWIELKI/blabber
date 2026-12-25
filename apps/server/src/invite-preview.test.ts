import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import Fastify from "fastify";
import { registerInvitePreviewRoutes } from "./invite-preview";
import { registerMaintenance } from "./maintenance";

const token = "0123456789abcdef".repeat(3);
const origin = "https://social.example.test";

function subject() {
  const app = Fastify();
  registerMaintenance(app, {
    featureFlag: { findUnique: async () => { throw new Error("Invite pages must not read the database"); } },
    errorLog: { create: async () => {} },
  } as unknown as Parameters<typeof registerMaintenance>[1]);
  registerInvitePreviewRoutes(app, origin);
  return app;
}

test("Discord receives a private group/channel preview without a secret, identity, or mutation", async (t) => {
  const app = subject();
  t.after(() => app.close());
  for (const code of [token, "a".repeat(48)]) {
    const res = await app.inject({ url: `/messages?invite=${code}`, headers: { "user-agent": "Discordbot/2.0", host: "other.example.test", "accept-language": "pl" } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "private, no-store");
    assert.equal(res.headers["referrer-policy"], "no-referrer");
    assert.equal(res.headers["set-cookie"], undefined);
    assert.equal(res.headers.location, undefined);
    assert.match(res.headers["content-security-policy"] as string, /script-src 'none'/);
    const [head] = res.body.split("</head>");
    assert.match(head!, /Zaproszenie do rozmowy/);
    assert.match(head!, /og:image" content="https:\/\/social.example.test\/invite-art\/chat-v2.png"/);
    assert.doesNotMatch(head!, new RegExp(code));
    assert.doesNotMatch(res.body.split("</head>")[1]!, /<img|og\/invite-card\//);
    assert.doesNotMatch(res.body, /other\.example\.test|og:url|type="module"|<iframe|<form/);
    assert.ok(res.body.includes(`href="/messages#invite=${code}"`));
    assert.equal(res.body.split(code).length, 2);
  }
  const head = await app.inject({ method: "HEAD", url: `/messages/?invite=${token}` });
  assert.equal(head.statusCode, 200);
  assert.equal(head.body, "");
});

test("beta goes to the existing enabled signup field and Community keeps its secret in the fragment", async (t) => {
  const app = subject();
  t.after(() => app.close());
  const beta = await app.inject("/register/?invite=BETA-TEST2-TEAM2");
  assert.equal(beta.statusCode, 200);
  assert.match(beta.body, /href="\/register\?invite=BETA-TEST2-TEAM2&amp;invite_continue=1"/);
  assert.doesNotMatch(beta.body.split("</head>")[0]!, /BETA-TEST2-TEAM2/);
  const community = await app.inject("/register?invite_card=community");
  assert.equal(community.statusCode, 200);
  assert.match(community.body, /\/invite-art\/community-v2.png/);
  assert.match(community.body, /href="\/register"/);
  assert.match(community.body, /location.hash/);
  assert.match(community.headers["content-security-policy"] as string, /script-src 'sha256-/);
});

test("malformed or duplicate credentials are not reflected, and no POST can redeem one", async (t) => {
  const app = subject();
  t.after(() => app.close());
  for (const url of ["/messages?invite=%3Cunsafe%3E", `/messages?invite=${token}&invite=${token}`, "/register?invite_card=other", "/register?invite=invalid"]) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 404);
    assert.equal(res.headers["cache-control"], "private, no-store");
    assert.equal(res.body, '{"error":"invitation_unavailable"}');
  }
  const isolated = Fastify();
  t.after(() => isolated.close());
  registerInvitePreviewRoutes(isolated, origin);
  assert.equal((await isolated.inject({ method: "POST", url: `/messages?invite=${token}` })).statusCode, 404);
});

test("each advertised artwork file is a 1200x630 raster PNG with a typed static path", async () => {
  const artwork = new Set<string>();
  for (const kind of ["chat", "beta", "community"]) {
    const bytes = await readFile(new URL(`../../web/public/invite-art/${kind}-v2.png`, import.meta.url));
    artwork.add(bytes.toString("base64"));
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1200, 630]);
    assert.ok(bytes.length < 200_000);
    // Legacy images are retained for existing external crawlers.
    assert.ok((await readFile(new URL(`../../web/public/invite-art/${kind}-v1.png`, import.meta.url))).length > 0);
  }
  assert.equal(artwork.size, 3, "generic invite types have distinct raster motifs");
});

test("Vercel selects the preview only for share links; continuations still reach the SPA", async () => {
  type Rule = {
    source: string; destination: { service: string };
    has?: { key: string; value?: string }[]; missing?: { key: string }[];
  };
  const { rewrites }: { rewrites: Rule[] } = JSON.parse(await readFile(new URL("../../../vercel.json", import.meta.url), "utf8"));
  const service = (path: string) => {
    const url = new URL(path, origin);
    return rewrites.find((rule) => new RegExp(`^${rule.source}$`).test(url.pathname) &&
      rule.has?.every(({ key, value }) => url.searchParams.has(key) && (value === undefined || url.searchParams.get(key) === value)) !== false &&
      rule.missing?.every(({ key }) => !url.searchParams.has(key)) !== false)?.destination.service;
  };
  for (const [path, expected] of [
    [`/messages/?invite=${token}`, "server"], [`/messages#invite=${token}`, "web"],
    ["/messages", "web"], ["/messages?stickerPack=example", "web"],
    ["/register?invite=BETA-TEST2-TEAM2", "server"], ["/register?invite=BETA-TEST2-TEAM2&invite_continue=1", "web"],
    ["/register?invite_card=community#join=example", "server"], ["/register#join=example", "web"],
    ["/invite-art/chat-v2.png", "web"],
    [`/og/invite-card/${"b".repeat(32)}-hero-v2.png`, "server"],
    [`/og/invite-card/${"b".repeat(32)}-v2.png`, "server"],
    // Previously shared artwork URLs remain available only through the same gate.
    ["/invite-art/chat-v1.png", "web"],
    [`/og/invite-card/${"b".repeat(32)}-hero.png`, "server"],
  ]) assert.equal(service(path!), expected, path);
});

test("explicit opt-in uses public metadata and real normalized WebP raster; retirement wins over in-flight rendering", async (t) => {
  const { default: sharp } = await import("sharp");
  const avatar = await sharp({ create: { width: 220, height: 220, channels: 3, background: "#fb3900" } }).webp().toBuffer();
  const banner = await sharp({ create: { width: 600, height: 220, channels: 3, background: "#1074d6" } }).webp().toBuffer();
  const publicId = "b".repeat(32);
  const title = "Hiking & outdoor club";
  let enabled = false;
  let current = true;
  let lookupError = false;
  let allow = true;
  let imageReads = 0;
  const app = Fastify();
  t.after(() => app.close());
  registerInvitePreviewRoutes(app, origin, {
    allow: async () => allow,
    metadata: async (value) => {
      if (lookupError) throw new Error(value);
      return enabled && value === token ? { publicId, name: title } : null;
    },
    artwork: async (value) => {
      imageReads++;
      if (lookupError) throw new Error(value);
      assert.equal(value, publicId);
      return enabled ? { name: title, avatar, banner } : null;
    },
    current: async (value, renderedName) => {
      assert.equal(value, publicId);
      assert.equal(renderedName, title);
      return current;
    },
  });
  const url = `/messages?invite=${token}`;
  const path = `/og/invite-card/${publicId}-v2.png`;
  const heroPath = `/og/invite-card/${publicId}-hero-v2.png`;
  const legacyPath = `/og/invite-card/${publicId}.png`;
  const legacyHeroPath = `/og/invite-card/${publicId}-hero.png`;
  const malformedAsset = await app.inject(`/og/invite-card/${token}.png`);
  assert.equal(malformedAsset.statusCode, 404);
  assert.equal((await app.inject(`/og/invite-card/${token}-hero.png`)).statusCode, 404);
  assert.equal(imageReads, 0, "a chat credential must not work as a media identifier");
  const genericHtml = (await app.inject(url)).body;
  assert.match(genericHtml, /\/invite-art\/chat-v2.png/);
  assert.doesNotMatch(genericHtml, /Hiking|\/og\/invite-card\//);
  const missing = await app.inject(path);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.headers["cache-control"], "private, no-store");
  assert.equal(missing.headers["content-type"], "image/png");

  const missingHero = await app.inject(heroPath);
  assert.equal((await app.inject(legacyPath)).statusCode, 404);
  assert.equal((await app.inject(legacyHeroPath)).statusCode, 404);
  assert.equal(missingHero.statusCode, 404);
  assert.equal(missingHero.headers["content-type"], "image/png");

  enabled = true;
  const live = await app.inject(url);
  assert.match(live.body, /property="og:title" content="Hiking &amp; outdoor club"/);
  assert.ok(live.body.includes(`property="og:image" content="${origin}${path}"`));
  assert.doesNotMatch(live.body.split("</head>")[0]!, new RegExp(token));
  assert.doesNotMatch((await app.inject(`/messages?invite=${"c".repeat(48)}`)).body, /\/og\/invite-card\//);
  const body = live.body.split("</head>")[1]!;
  assert.doesNotMatch(body, /Invitation to chat|Zaproszenie do rozmowy/);
  const polishImage = await app.inject({ url: path, headers: { "accept-language": "pl" } });
  assert.ok(body.includes(`<img src="${heroPath}" alt=""`));
  assert.ok(!body.includes(path), "the Discord card never appears inside the page");
  assert.equal(body.match(/Hiking &amp; outdoor club/g)?.length, 1, "the group name appears only in the heading");
  assert.equal(live.body.split(token).length, 2, "the join code appears only in the CTA");
  const hero = await app.inject(heroPath);
  assert.equal(hero.statusCode, 200);
  assert.equal(hero.headers["cache-control"], "private, no-store");
  assert.equal(hero.headers["referrer-policy"], "no-referrer");
  assert.equal(hero.headers["content-type"], "image/png");
  const { data: heroPixels, info: heroInfo } = await sharp(hero.rawPayload).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([heroInfo.width, heroInfo.height, heroInfo.channels], [1096, 324, 3]);
  const heroPixel = (x: number, y: number) => heroPixels.subarray((y * heroInfo.width + x) * 3, (y * heroInfo.width + x) * 3 + 3);
  assert.ok(heroPixel(548, 162)[2]! > heroPixel(548, 162)[0]! + 100);
  assert.ok(heroPixel(110, 220)[0]! > heroPixel(110, 220)[2]! + 140);
  const image = await app.inject(path);
  assert.equal(image.statusCode, 200);
  assert.equal(image.headers["cache-control"], "private, no-store");
  assert.equal(image.headers["content-type"], "image/png");
  assert.deepEqual(polishImage.rawPayload, image.rawPayload, "the personalized PNG does not bake in localized invite text");
  assert.deepEqual((await app.inject(legacyPath)).rawPayload, image.rawPayload, "old public artwork aliases use the same live renderer and privacy gate");
  assert.deepEqual((await app.inject(legacyHeroPath)).rawPayload, hero.rawPayload);
  const { data: pixels, info } = await sharp(image.rawPayload).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [1200, 630, 3]);
  const pixel = (x: number, y: number) => [...pixels.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  const [red, , blue] = pixel(550, 170);
  assert.ok(blue! > red! + 100, "supplied blue banner is in the preview PNG");
  const [avatarRed, , avatarBlue] = pixel(134, 400);
  assert.ok(avatarRed! > avatarBlue! + 140, "supplied red avatar is in the preview PNG");
  assert.deepEqual(pixel(1120, 47), [11, 23, 37], "the header has no decorative dash");
  assert.deepEqual(pixel(100, 558), [11, 23, 37], "the area below the avatar stays intentionally clear");

  current = false;
  const retired = await app.inject(path);
  assert.equal(retired.statusCode, 404);
  assert.deepEqual(retired.rawPayload, missing.rawPayload);
  const retiredHero = await app.inject(heroPath);
  assert.equal(retiredHero.statusCode, 404);
  assert.deepEqual(retiredHero.rawPayload, missingHero.rawPayload);
  assert.equal((await app.inject(legacyPath)).statusCode, 404);
  assert.equal((await app.inject(legacyHeroPath)).statusCode, 404);
  for (const [fail, permitted] of [[true, true], [false, false]]) {
    lookupError = fail!;
    allow = permitted!;
    assert.equal((await app.inject(url)).body, genericHtml);
    assert.equal((await app.inject(path)).statusCode, 404);
  }
});

test("the opt-in landing escapes the name and never copies an invite into metadata", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  registerInvitePreviewRoutes(app, origin, {
    allow: async () => true,
    metadata: async () => ({ publicId: "e".repeat(32), name: `<Club & "friends"> — hiking · weekends ${token}` }),
    artwork: async () => { throw new Error("landing must not fetch media bytes"); },
    current: async () => false,
  });
  const response = await app.inject(`/messages?invite=${token}`);
  assert.equal(response.statusCode, 200);
  assert.ok(response.body.includes('<h1 dir="auto">&lt;Club &amp; &quot;friends&quot;&gt; — hiking · weekends</h1>'));
  assert.doesNotMatch(response.body.split("</head>")[0]!, new RegExp(token));
  assert.equal(response.body.split(token).length, 2);
});

test("corrupt and missing uploads produce safe PNGs, and long titles fit the name panel", async () => {
  const { default: sharp } = await import("sharp");
  const { renderInviteCardPng, renderInviteHeroPng } = await import("./invite-card-png");
  const corrupt = Buffer.from("RIFFfakeWEBP-WEBP-bytes");
  const title = "Żółty klub – weekendowe wycieczki, gry i dłuższe spotkania";
  const art = { name: title, avatar: corrupt, banner: corrupt };
  for (const [image, width, height] of [
    [await renderInviteCardPng(art), 1200, 630],
    [await renderInviteHeroPng(art), 1096, 324],
  ] as const) {
    const metadata = await sharp(image).metadata();
    assert.deepEqual([metadata.format, metadata.width, metadata.height], ["png", width, height]);
    assert.ok(image.length < 200_000);
  }
  const image = await renderInviteCardPng(art);
  const textBox = await sharp(image).extract({ left: 247, top: 424, width: 902, height: 137 }).removeAlpha().raw().toBuffer();
  let brightPixels = 0;
  for (let i = 0; i < textBox.length; i += 3) if (textBox[i]! > 200 && textBox[i + 1]! > 200) brightPixels++;
  assert.ok(brightPixels > 500, "the long, non-ASCII group name is rasterized visibly");
});
