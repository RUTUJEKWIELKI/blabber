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
    assert.match(head!, /og:image" content="https:\/\/social.example.test\/invite-art\/chat-v1.png"/);
    assert.doesNotMatch(head!, new RegExp(code));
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
  assert.match(community.body, /\/invite-art\/community-v1.png/);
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
  for (const kind of ["chat", "beta", "community"]) {
    const bytes = await readFile(new URL(`../../web/public/invite-art/${kind}-v1.png`, import.meta.url));
    assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1200, 630]);
    assert.ok(bytes.length < 200_000);
  }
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
    ["/invite-art/chat-v1.png", "web"],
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
  const path = `/og/invite-card/${publicId}.png`;
  const malformedAsset = await app.inject(`/og/invite-card/${token}.png`);
  assert.equal(malformedAsset.statusCode, 404);
  assert.equal(imageReads, 0, "a chat credential must not work as a media identifier");
  const genericHtml = (await app.inject(url)).body;
  assert.match(genericHtml, /\/invite-art\/chat-v1.png/);
  assert.doesNotMatch(genericHtml, /Hiking|\/og\/invite-card\//);
  const missing = await app.inject(path);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.headers["cache-control"], "private, no-store");
  assert.equal(missing.headers["content-type"], "image/png");

  enabled = true;
  const live = await app.inject(url);
  assert.match(live.body, /property="og:title" content="Hiking &amp; outdoor club"/);
  assert.ok(live.body.includes(`property="og:image" content="${origin}${path}"`));
  assert.doesNotMatch(live.body.split("</head>")[0]!, new RegExp(token));
  assert.doesNotMatch((await app.inject(`/messages?invite=${"c".repeat(48)}`)).body, /\/og\/invite-card\//);
  const image = await app.inject(path);
  assert.equal(image.statusCode, 200);
  assert.equal(image.headers["cache-control"], "private, no-store");
  assert.equal(image.headers["content-type"], "image/png");
  const { data: pixels, info } = await sharp(image.rawPayload).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [1200, 630, 3]);
  const pixel = (x: number, y: number) => [...pixels.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  const [red, , blue] = pixel(550, 170);
  assert.ok(blue! > red! + 100, "supplied blue banner is in the preview PNG");
  const [avatarRed, , avatarBlue] = pixel(130, 365);
  assert.ok(avatarRed! > avatarBlue! + 140, "supplied red avatar is in the preview PNG");

  current = false;
  const retired = await app.inject(path);
  assert.equal(retired.statusCode, 404);
  assert.deepEqual(retired.rawPayload, missing.rawPayload);
  for (const [fail, permitted] of [[true, true], [false, false]]) {
    lookupError = fail!;
    allow = permitted!;
    assert.equal((await app.inject(url)).body, genericHtml);
    assert.equal((await app.inject(path)).statusCode, 404);
  }
});
