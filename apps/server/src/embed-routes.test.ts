import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import Fastify from "fastify";
import sharp from "sharp";

import { escapeHtml, parseOembedTarget, registerEmbedRoutes, richTextHtml, type EmbedOptions } from "./embed";
import { knownProcedurePath, loggablePath, registerMaintenance, registerPrivateNotFoundHandler, replyAlreadySent, resetMaintenanceCacheForTests } from "./maintenance";
import { registerPlatformRoutes } from "./platform";
import { drawOgPng } from "./og-png";

/**
 * Regression tests for the embed 500 / double-response bug:
 * varlock's leak scanner throws when a response body contains a value
 * marked sensitive in .env.schema. Embed/share pages link back to the
 * web origin (CORS_ORIGIN) and the server origin (BETTER_AUTH_URL) by
 * design, so those must stay @public; and the error handler must never
 * send a second response after a handler already answered.
 */

const WEB = "https://web.example.test";
const SERVER = "https://api.example.test";
const SECRET_SENTINEL = "super-secret-sentinel-value-1234567890";

const post = {
  id: "post1",
  content: "hello embed",
  parentId: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  editedAt: null,
  scheduledAt: null,
  deletedAt: null,
  moderation: null,
  author: { id: "u1", name: "Ada", username: "ada", image: null, suspendedUntil: null, isPrivate: false },
  quotedPost: null,
  pollEndsAt: null,
  pollOptions: [],
  _count: { likes: 2, replies: 1 },
};

const profile = {
  id: "u1",
  name: "Ada",
  username: "ada",
  image: null,
  bio: "bio text",
  website: null,
  city: null,
  country: null,
  createdAt: new Date("2025-01-01T00:00:00Z"),
  suspendedUntil: null,
  isPrivate: false,
  _count: { posts: 3, followers: 4, following: 5 },
};

const replyFixture = { ...post, id: "reply1", parentId: post.id, content: "Synthetic reply", quotedPost: null };

function fakeDb() {
  const publicActor = (id: string) => ({ ...post.author, id, username: id });
  return {
    async $transaction(project: (db: unknown) => Promise<unknown>, options: unknown) {
      assert.deepEqual(options, { isolationLevel: "RepeatableRead" });
      return project(this);
    },
    post: {
      findUnique: async ({ where }: any) => (where.id === "post1" ? post : null),
      findMany: async ({ where }: any) => where?.parentId === post.id ? [replyFixture] : [],
    },
    like: { findMany: async () => ["like1", "like2"].map(id => ({ user: publicActor(id) })) },
    repost: { findMany: async () => ["repost1", "repost2", "repost3"].map(id => ({ user: publicActor(id) })) },
    pollVote: { findMany: async () => [] },
    user: {
      findFirst: async ({ where }: any) => (where.username === "ada" || where.id === "u1" ? profile : null),
      findMany: async () => [],
    },
    accountState: { findMany: async () => [] },
    accountDeletion: { findMany: async () => [] },
    postMetaSocial: { findMany: async () => [
      { postId: "post1", authorId: "u1", visibility: "public", spoiler: false, contentWarning: null, threadId: null, threadPosition: null },
      { postId: "reply1", authorId: "u1", visibility: "public", spoiler: false, contentWarning: null, threadId: null, threadPosition: null },
    ] },
    $queryRaw: async () => [{ count: 1n }],
    featureFlag: { findUnique: async () => null },
    errorLog: { create: async () => ({}) },
  };
}

async function buildApp() {
  const app = Fastify({ logger: false });
  const db = fakeDb();
  registerMaintenance(app as never, db as never);
  registerEmbedRoutes(app as never, { db: db as never, webOrigin: WEB, serverOrigin: SERVER });
  registerPlatformRoutes(app as never, { db: db as never, webOrigin: WEB, serverOrigin: SERVER });
  // Handler that answers, then throws — the varlock-leak shape.
  app.get("/test/send-then-throw", async (_req, reply) => {
    reply.status(200).send("first-response");
    throw new Error("boom after send");
  });
  app.get("/test/throw", async () => {
    throw new Error("boom before send");
  });
  await app.ready();
  return app;
}

test("embed/share routes answer once with the right status and no secrets", async () => {
  const app = await buildApp();
  try {
    const cases: Array<[string, number]> = [
      ["/embed/posts/post1", 200],
      ["/embed/posts/missing", 404],
      ["/embed/users/ada", 200],
      ["/embed/users/missing", 404],
      ["/s/posts/post1", 200],
      ["/s/posts/missing", 404],
      ["/s/users/ada", 200],
      ["/s/", 200],
      ["/og/posts/post1.png", 200],
      ["/og/posts/post1.svg", 308],
      ["/og/users/ada.png", 200],
      ["/og/default.png", 200],
      ["/og/posts/missing.svg", 404],
      [`/oembed?url=${encodeURIComponent(`${SERVER}/s/posts/post1`)}&format=json`, 200],
      ["/oembed?url=https://nope.example/x&format=json", 404],
      ["/embed.js", 200],
      ["/s/explore", 200],
      ["/robots.txt", 200],
    ];
    for (const [url, status] of cases) {
      const res = await app.inject({ method: "GET", url });
      assert.equal(res.statusCode, status, `${url} -> ${res.statusCode}: ${res.body.slice(0, 200)}`);
      assert.ok(!res.body.includes(SECRET_SENTINEL), `${url} leaked a secret sentinel`);
      assert.ok(!res.body.includes("DETECTED LEAKED"), `${url} tripped the leak scanner`);
    }
    // Public origins are linked on purpose (that is what share pages do).
    const embed = await app.inject({ method: "GET", url: "/embed/posts/post1" });
    assert.ok(embed.body.includes(`${WEB}/posts/post1`));
    assert.match(embed.headers["content-type"] as string, /text\/html/);
  } finally {
    await app.close();
  }
});

test("error handler never sends a second response", async () => {
  const app = await buildApp();
  try {
    const sent = await app.inject({ method: "GET", url: "/test/send-then-throw" });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.body, "first-response");

    const thrown = await app.inject({ method: "GET", url: "/test/throw" });
    assert.equal(thrown.statusCode, 500);
    // 5xx details stay server-side.
    assert.ok(!thrown.body.includes("boom before send"));
  } finally {
    await app.close();
  }
});

test("recovery links and auth exceptions never enter HTTP error records", async (t) => {
  const url = "/api/auth/reset-password/" + SECRET_SENTINEL + "?callbackURL=unlogged";
  assert.equal(loggablePath(url), "/api/auth/*");
  assert.equal(loggablePath("/health?test=private", "/health"), "/health");
  const errors: unknown[] = [];
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  registerMaintenance(app, {
    featureFlag: { findUnique: async () => null },
    errorLog: { create: async (args) => { errors.push(args); } },
  });
  app.get("/api/auth/*", async () => { throw new Error(SECRET_SENTINEL); });
  const result = await app.inject({ url });
  assert.equal(result.statusCode, 500);
  assert.equal(result.headers["cache-control"], "no-store");
  assert.equal(errors.length, 1);
  assert.ok(!JSON.stringify(errors).includes(SECRET_SENTINEL));
  assert.ok(!result.body.includes(SECRET_SENTINEL));
});

test("access and error logs use route templates and omit unregistered URLs", async (t) => {
  const logs: string[] = [];
  const errors: unknown[] = [];
  const app = Fastify({ logger: {
    stream: { write: (line) => { logs.push(String(line)); } },
    serializers: { req: (req) => ({ method: req.method, url: loggablePath(req.url, req.routeOptions?.url) }) },
  } });
  t.after(() => app.close());
  registerPrivateNotFoundHandler(app);
  registerMaintenance(app, {
    featureFlag: { findUnique: async () => null },
    errorLog: { create: async (args) => { errors.push(args); } },
  });
  app.get("/test/:id", async () => { throw new Error("fixture"); });
  const failed = await app.inject({ url: `/test/${SECRET_SENTINEL}?key=${SECRET_SENTINEL}` });
  assert.equal(failed.statusCode, 500);
  assert.ok(JSON.stringify(errors).includes("/test/:id"));
  assert.ok(!JSON.stringify(errors).includes(SECRET_SENTINEL));
  const missing = await app.inject({ url: `/missing/${SECRET_SENTINEL}?key=${SECRET_SENTINEL}` });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.headers["cache-control"], "no-store");
  assert.ok(!missing.body.includes(SECRET_SENTINEL));
  assert.ok(logs.some((line) => line.includes("/test/:id")));
  assert.ok(!logs.some((line) => line.includes(SECRET_SENTINEL)));
  assert.equal(knownProcedurePath({ "chat.list": true }, "chat.list"), "chat.list");
  assert.equal(knownProcedurePath({}, SECRET_SENTINEL), undefined);
  assert.equal(knownProcedurePath({}, "constructor"), undefined);
});

test("replyAlreadySent covers sent flag and raw socket state", () => {
  assert.equal(replyAlreadySent({ sent: true }), true);
  assert.equal(replyAlreadySent({ raw: { headersSent: true } }), true);
  assert.equal(replyAlreadySent({ raw: { writableEnded: true } }), true);
  assert.equal(replyAlreadySent({ sent: false, raw: {} }), false);
  assert.equal(replyAlreadySent(undefined), false);
});

test("maintenance hook and error handler skip already-sent replies (unit)", async () => {
  let hook: any;
  let errorHandler: any;
  const stub = {
    addHook: (_name: string, fn: any) => {
      hook = fn;
    },
    setErrorHandler: (fn: any) => {
      errorHandler = fn;
    },
  };
  const db = {
    featureFlag: { findUnique: async () => ({ enabled: true, value: { message: "down" } }) },
    errorLog: { create: async () => ({}) },
  };
  registerMaintenance(stub as never, db as never);
  resetMaintenanceCacheForTests();

  const makeReply = (sent: boolean) => {
    const calls: string[] = [];
    const reply: any = {
      sent,
      status: () => (calls.push("status"), reply),
      header: () => (calls.push("header"), reply),
      send: () => (calls.push("send"), reply),
    };
    return { reply, calls };
  };

  // Maintenance on + reply already sent -> no second response.
  const a = makeReply(true);
  await hook({ url: "/embed/posts/post1" }, a.reply);
  assert.deepEqual(a.calls, []);

  // Maintenance on + fresh reply -> exactly one 503 send.
  const b = makeReply(false);
  await hook({ url: "/embed/posts/post1" }, b.reply);
  assert.deepEqual(b.calls, ["status", "header", "send"]);

  // Error after send -> no second response; error before send -> one.
  const c = makeReply(true);
  errorHandler(new Error("after send"), { url: "/x" }, c.reply);
  assert.deepEqual(c.calls, []);
  const d = makeReply(false);
  errorHandler(new Error("before send"), { url: "/x" }, d.reply);
  assert.deepEqual(d.calls, ["status", "send"]);
  resetMaintenanceCacheForTests();
});

test(".env.schema keeps public origins @public and secrets sensitive", () => {
  const schema = readFileSync(new URL("../.env.schema", import.meta.url), "utf8");
  const annotationFor = (key: string) => {
    const lines = schema.split("\n");
    const idx = lines.findIndex((line) => line.startsWith(`${key}=`));
    assert.ok(idx > 0, `${key} missing from .env.schema`);
    // Nearest preceding annotation comment (skipping prose comments).
    for (let i = idx - 1; i >= 0; i -= 1) {
      const line = lines[i]!.trim();
      if (line.startsWith("# @")) return line;
      if (!line.startsWith("#")) break;
    }
    return "";
  };
  // These values appear in share/embed/auth-redirect responses by
  // design; marking them sensitive makes varlock throw mid-response.
  for (const key of ["CORS_ORIGIN", "BETTER_AUTH_URL", "POLAR_SUCCESS_URL", "AWS_ACCESS_KEY_ID"]) {
    assert.match(annotationFor(key), /@public/, `${key} must stay @public`);
  }
  for (const key of ["BETTER_AUTH_SECRET", "DATABASE_URL", "POLAR_ACCESS_TOKEN", "AWS_SECRET_ACCESS_KEY"]) {
    assert.doesNotMatch(annotationFor(key), /@public/, `${key} must stay sensitive`);
  }
  assert.match(annotationFor("POLAR_ACCESS_TOKEN"), /@optional/, "unused billing must not require a synthetic secret");
});

/** Exercise only synthetic data and the in-process Fastify adapter. */
function publicApp(db: unknown, loadRaster?: EmbedOptions["loadRaster"], allow?: EmbedOptions["allow"]) {
  const app = Fastify({ logger: false });
  const options = { db: db as never, webOrigin: WEB, serverOrigin: SERVER, loadRaster, allow };
  registerEmbedRoutes(app as never, options);
  registerPlatformRoutes(app as never, options);
  return app;
}

test("feeds, sitemap and previews share the same explicit-public gate", async (t) => {
  const sample = (id: string, patch: Record<string, unknown> = {}) => ({
    ...post, id, content: "entry-" + id + " #common", ...patch,
  });
  const unavailable = (id: string) => ({ ...post.author, id, username: id });
  const rows = [
    sample("visible"), sample("missing"), sample("mismatch"), sample("private"),
    sample("warned"), sample("spoiler"), sample("unknown"), sample("later", { scheduledAt: new Date("2099-01-01") }),
    sample("overdue", { scheduledAt: new Date("2000-01-01") }),
    sample("deleted", { deletedAt: new Date() }), sample("hidden", { moderation: { postId: "hidden" } }),
    sample("reply", { parentId: "unavailable" }),
    sample("blocked", { imageUrl: "https://pornhub.com/example" }),
    sample("deactivated", { author: unavailable("paused") }),
    sample("closing", { author: unavailable("closing") }),
    sample("suspended", { author: { ...unavailable("suspended"), suspendedUntil: new Date("2099-01-01") } }),
    sample("locked", { author: { ...unavailable("locked"), isPrivate: true } }),
    sample("thread-part"), sample("orphaned-thread-part"), sample("restricted-title"),
    sample("restricted-label", { content: "[NSFW] example #common" }),
  ];
  const app = publicApp({
    ...fakeDb(),
    user: { findFirst: async () => profile, findMany: async () => rows.map(({ author }) => author) },
    post: {
      findUnique: async ({ where }: { where: { id: string } }) => rows.find((row) => row.id === where.id),
      findMany: async () => rows,
    },
    accountState: { findMany: async () => [{ userId: "paused", deactivatedAt: new Date() }] },
    accountDeletion: { findMany: async () => [{ userId: "closing" }] },
    postMetaSocial: { findMany: async () => rows.filter(({ id }) => id !== "missing").map(({ id, author }) => ({
      postId: id,
      authorId: id === "mismatch" ? "unrelated" : author.id,
      visibility: id === "private" ? "friends" : id === "unknown" ? "new-mode" : "public",
      threadId: id === "thread-part" ? "private" : id === "visible" ? "visible" : null,
      threadPosition: id === "thread-part" || id === "orphaned-thread-part" ? 2 : id === "visible" ? 1 : null,
      spoiler: id === "spoiler",
      contentWarning: id === "warned" ? "warning" : null,
      title: id === "restricted-title" ? "[18+] example" : null,
    })) },
  });
  t.after(() => app.close());
  for (const url of ["/rss/users/ada.xml", "/rss/tags/common.xml", "/feed/users/ada.json", "/sitemap.xml"]) {
    const res = await app.inject({ url });
    assert.equal(res.statusCode, 200, url);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.ok(res.body.includes("/posts/visible"), url);
    for (const { id } of rows.slice(1)) assert.ok(!res.body.includes("/posts/" + id), url + " " + id);
    if (url === "/sitemap.xml") {
      assert.ok(res.body.includes("/users/ada"));
      assert.ok(res.body.includes("/compare</loc>"));
      assert.ok(res.body.includes("/changelog</loc>"));
      for (const draft of ["/terms", "/privacy", "/community-guidelines"]) assert.ok(!res.body.includes(draft + "</loc>"));
      for (const id of ["paused", "closing", "suspended", "locked"]) assert.ok(!res.body.includes("/users/" + id));
    }
  }
  for (const { id } of rows.slice(1)) {
    const res = await app.inject({ url: "/embed/posts/" + id });
    assert.equal(res.statusCode, 404, id);
    assert.ok(!res.body.includes("entry-" + id));
  }
  for (const url of ["/s/posts/private", "/posts/private", "/og/posts/private.png", "/og/posts/private.svg", "/oembed?url=" + encodeURIComponent(SERVER + "/s/posts/private")]) {
    const res = await app.inject({ url });
    assert.equal(res.statusCode, 404, url);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.ok(!res.body.includes("entry-private"));
  }
});

test("disabling a quoted author removes only the quote, not the public parent", async (t) => {
  let paused = false;
  const quote = { ...post, id: "q", content: "quote-sentinel", author: { ...post.author, id: "u2" } };
  const app = publicApp({
    ...fakeDb(),
    post: { ...fakeDb().post, findUnique: async () => ({ ...post, quotedPost: quote }) },
    postMetaSocial: { findMany: async () => [post, quote].map(({ id, author }) => ({
      postId: id, authorId: author.id, visibility: "public", spoiler: false, contentWarning: null, threadId: null, threadPosition: null,
    })) },
    accountState: { findMany: async () => paused ? [{ userId: "u2", deactivatedAt: new Date() }] : [] },
  });
  t.after(() => app.close());
  const url = "/embed/posts/post1";
  assert.match((await app.inject({ url })).body, /quote-sentinel/);
  paused = true;
  const res = await app.inject({ url });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /hello embed/);
  assert.doesNotMatch(res.body, /quote-sentinel/);
  assert.equal(res.headers["cache-control"], "no-store");
});

test("unavailable profiles do not produce shares or feeds; a failed policy lookup never exports content", async (t) => {
  let unavailable = true;
  const db = fakeDb();
  const app = publicApp({
    ...db,
    post: { ...db.post, findMany: async () => [post] },
    accountState: { findMany: async () => {
      if (!unavailable) throw new Error("state lookup failed");
      return [{ userId: "u1", deactivatedAt: new Date() }];
    } },
  });
  t.after(() => app.close());
  for (const url of ["/s/users/ada", "/embed/users/ada", "/rss/users/ada.xml", "/feed/users/ada.json"]) {
    assert.equal((await app.inject({ url })).statusCode, 404, url);
  }
  unavailable = false;
  for (const url of ["/s/posts/post1", "/embed/users/ada", "/sitemap.xml", "/feed/users/ada.json"]) {
    const res = await app.inject({ url });
    assert.equal(res.statusCode, 500, url);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.doesNotMatch(res.body, /hello embed|bio text/);
  }
});

test("signed-out cards respect profile field settings after a visibility change", async (t) => {
  let visibility: Record<string, unknown> = {};
  const user = { ...profile, website: "https://profile.example.test", city: "Exampleville", country: "Exampleland" };
  const app = publicApp({
    ...fakeDb(),
    user: { findFirst: async () => user },
    accountState: { findMany: async () => [{ userId: user.id, deactivatedAt: null, fieldVisibility: visibility }] },
  });
  t.after(() => app.close());
  const url = "/embed/users/ada?lang=en";
  const first = await app.inject({ url });
  assert.equal(first.statusCode, 200);
  assert.match(first.body, /Exampleville/);
  assert.match(first.body, /profile\.example\.test/);
  assert.match(first.body, /4 followers/);
  assert.match(first.body, /5 following/);
  visibility = { website: "followers", location: "onlyMe", followers: false };
  const second = await app.inject({ url });
  assert.equal(second.statusCode, 200);
  assert.equal(second.headers["cache-control"], "no-store");
  assert.doesNotMatch(second.body, /Exampleville|Exampleland|profile\.example\.test|4 followers|5 following/);
  assert.match(second.body, /bio text/);
});

test("changing audience, withholding metadata or deleting a post invalidates every guest preview", async (t) => {
  const db = fakeDb();
  let audience: string | null = "public";
  let deletedAt: Date | null = null;
  const app = publicApp({
    ...db,
    post: { ...db.post, findUnique: async () => ({ ...post, deletedAt }) },
    postMetaSocial: { findMany: async () => audience === null ? [] : [
      { postId: post.id, authorId: post.author.id, visibility: audience, spoiler: false, contentWarning: null, threadId: null, threadPosition: null },
    ] },
  });
  t.after(() => app.close());
  for (const [mode, deleted, status] of [
    ["public", false, 200], ["friends", false, 404], [null, false, 404], ["public", true, 404],
  ] as const) {
    audience = mode;
    deletedAt = deleted ? new Date() : null;
    for (const url of [
      "/embed/posts/post1", "/s/posts/post1", "/posts/post1", "/og/posts/post1.png",
      "/oembed?url=" + encodeURIComponent(SERVER + "/s/posts/post1"),
    ]) {
      const res = await app.inject({ url });
      assert.equal(res.statusCode, status, url);
      assert.equal(res.headers["cache-control"], "no-store", url);
      if (status === 404) assert.doesNotMatch(res.body, /hello embed|Ada/);
    }
  }
});

test("guest posts wait for a reader action and carry only the canonical discussion into registration", async (t) => {
  const app = await buildApp();
  t.after(() => app.close());
  const res = await app.inject({ url: "/s/posts/post1?lang=en&returnTo=%2Fsettings" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.doesNotMatch(res.body, /<script|location\.replace|settings/);
  assert.match(res.body, /<article>[\s\S]*Ada[\s\S]*hello embed[\s\S]*1 reply[\s\S]*<\/article>/);
  assert.ok(res.body.includes('property="og:type" content="article"'));
  assert.ok(res.body.includes('type="application/json+oembed"'));
  assert.ok(res.body.includes(`href="${WEB}/posts/post1"`));
  assert.ok(res.body.includes(`href="${WEB}/register?returnTo=%2Fposts%2Fpost1"`));
  const localized = await app.inject({ url: "/s/posts/post1?lang=pl" });
  assert.match(localized.body, /Załóż konto i dołącz do rozmowy/);
  const missing = await app.inject({ url: "/s/posts/missing" });
  assert.equal(missing.statusCode, 404);
  assert.doesNotMatch(missing.body, /<article>|register\?returnTo|hello embed/);
});

test("OG and oEmbed advertise and serve first-party PNG bytes without reusing remote avatars", async t => {
  const avatar = "https://other.example.test/arbitrary.svg";
  const db = fakeDb();
  const app = publicApp({
    ...db,
    user: { findFirst: async () => ({ ...profile, image: avatar }) },
    post: { ...db.post, findUnique: async () => ({ ...post, author: { ...post.author, image: avatar } }) },
  });
  t.after(() => app.close());

  const cards = [
    ["/s/", "/og/default.png?v=3"],
    ["/s/explore", "/og/explore.png?lang=en&v=3"],
    ["/explore", "/og/explore.png?lang=en&v=3"],
    ["/s/tags/news", "/og/tags/news.png?lang=en&v=3"],
    ["/tags/news", "/og/tags/news.png?lang=en&v=3"],
    ["/s/tags/%C5%BC%C3%B3%C5%82w", "/og/tags/%C5%BC%C3%B3%C5%82w.png?lang=en&v=3"],
    ["/s/posts/post1", "/og/posts/post1.png?lang=en&v=3"],
    ["/posts/post1", "/og/posts/post1.png?lang=en&v=3"],
    ["/posts/post1/", "/og/posts/post1.png?lang=en&v=3"],
    ["/s/users/ada", "/og/users/ada.png?lang=en&v=3"],
    ["/users/by-username/ada", "/og/users/ada.png?lang=en&v=3"],
    ["/users/by-username/ada/", "/og/users/ada.png?lang=en&v=3"],
    ["/s/profiles/u1", "/og/profiles/u1.png?lang=en&v=3"],
    ["/profile/u1", "/og/profiles/u1.png?lang=en&v=3"],
    ["/profile/u1/", "/og/profiles/u1.png?lang=en&v=3"],
  ] as const;
  const images = new Map<string, Buffer>();
  for (const [url, imagePath] of cards) {
    const page = await app.inject({ url, headers: { "accept-language": "en", "user-agent": "Discordbot/2.0" } });
    assert.equal(page.statusCode, 200, url);
    assert.ok(page.body.includes(`<meta property="og:image" content="${escapeHtml(SERVER + imagePath)}"`), url);
    assert.ok(page.body.includes(`<meta property="og:image:secure_url" content="${escapeHtml(SERVER + imagePath)}"`), url);
    assert.ok(page.body.includes(`<meta name="twitter:image" content="${escapeHtml(SERVER + imagePath)}"`), url);
    assert.ok(page.body.includes('<meta property="og:image:type" content="image/png"'), url);
    assert.ok(page.body.includes('<meta name="twitter:image:alt" content="'), url);
    assert.ok(!page.body.includes(avatar), url);
    if (images.has(imagePath)) continue;
    const raster = await app.inject({ url: imagePath });
    assert.equal(raster.statusCode, 200, imagePath);
    assert.equal(raster.headers["content-type"], "image/png");
    assert.equal(raster.headers["x-content-type-options"], "nosniff");
    assert.equal(raster.headers["cache-control"], imagePath === "/og/default.png?v=3" ? "public, max-age=86400"
      : imagePath.startsWith("/og/explore.png") ? "public, max-age=3600" : "no-store");
    const head = await app.inject({ method: "HEAD", url: imagePath });
    assert.equal(head.statusCode, 200);
    assert.equal(head.headers["content-type"], "image/png");
    assert.equal(head.body, "");
    assert.equal(raster.rawPayload.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const { width, height, format } = await sharp(raster.rawPayload).metadata();
    assert.deepEqual({ width, height, format }, { width: 1200, height: 630, format: "png" });
    images.set(imagePath, raster.rawPayload);
  }

  assert.notDeepEqual(images.get("/og/posts/post1.png?lang=en&v=3"), images.get("/og/default.png?v=3"), "a live post should render its own card");
  assert.notDeepEqual(images.get("/og/users/ada.png?lang=en&v=3"), images.get("/og/default.png?v=3"), "a live profile should render its own card");

  assert.deepEqual(images.get("/og/profiles/u1.png?lang=en&v=3"), images.get("/og/users/ada.png?lang=en&v=3"));
  assert.notDeepEqual(images.get("/og/explore.png?lang=en&v=3"), images.get("/og/tags/news.png?lang=en&v=3"));
  assert.notDeepEqual(images.get("/og/tags/news.png?lang=en&v=3"), images.get("/og/tags/%C5%BC%C3%B3%C5%82w.png?lang=en&v=3"));
  assert.equal((await app.inject({ url: "/og/tags/123.png" })).statusCode, 404);
  assert.equal((await app.inject({ url: "/og/tags/news.svg" })).statusCode, 404);
  for (const [url, imagePath] of [["/s/posts/post1", "/og/posts/post1.png"], ["/s/users/ada", "/og/users/ada.png"], ["/s/profiles/u1", "/og/profiles/u1.png"]]) {
    const oembed = await app.inject({ url: "/oembed?lang=en&url=" + encodeURIComponent(SERVER + url) });
    assert.equal(oembed.statusCode, 200);
    const { thumbnail_url, thumbnail_width, thumbnail_height } = oembed.json();
    assert.deepEqual({ thumbnail_url, thumbnail_width, thumbnail_height }, {
      thumbnail_url: SERVER + imagePath + "?lang=en&v=3", thumbnail_width: 1200, thumbnail_height: 630,
    });
    const legacy = await app.inject({ url: imagePath!.replace(".png", ".svg") + "?lang=en" });
    assert.equal(legacy.statusCode, 308);
    assert.equal(legacy.headers.location, thumbnail_url);
    assert.equal(legacy.headers["cache-control"], "no-store");
  }
});

test("profile crawler and raster output track live visibility", async t => {
  let isPrivate = false;
  const app = publicApp({
    ...fakeDb(),
    user: { findFirst: async () => ({ ...profile, isPrivate }) },
  });
  t.after(() => app.close());
  for (const isHidden of [false, true]) {
    isPrivate = isHidden;
    for (const url of ["/og/users/ada.png", "/users/by-username/ada", "/s/users/ada", "/og/profiles/u1.png", "/profile/u1", "/s/profiles/u1", "/embed/profiles/u1", "/oembed?url=" + encodeURIComponent(SERVER + "/s/profiles/u1")]) {
      const sessionless = await app.inject({ url });
      assert.equal(sessionless.statusCode, isHidden ? 404 : 200, url);
      assert.equal(sessionless.headers["cache-control"], "no-store");
      if (isHidden) {
        assert.doesNotMatch(sessionless.body, /Ada|bio text/);
        assert.notEqual(sessionless.headers["content-type"], "image/png");
      }
    }
  }
});

test("canonical profile metadata also works without a username; old username routes remain unavailable", async t => {
  const match = (key: { where: { id?: string } }) => key.where.id === "u1" ? { ...profile, username: null } : null;
  const app = publicApp({ ...fakeDb(), user: { findFirst: async (key: Parameters<typeof match>[0]) => match(key) } });
  t.after(() => app.close());
  for (const url of ["/profile/u1", "/s/profiles/u1", "/embed/profiles/u1", "/og/profiles/u1.png"]) {
    assert.equal((await app.inject({ url })).statusCode, 200, url);
  }
  for (const url of ["/users/by-username/ada", "/og/users/ada.png", "/profile/unknown"]) {
    assert.equal((await app.inject({ url })).statusCode, 404, url);
  }
  const share = await app.inject({ url: "/profile/u1" });
  assert.doesNotMatch(share.body, /@null|@undefined/);
  const oembed = await app.inject({ url: "/oembed?url=" + encodeURIComponent(SERVER + "/s/profiles/u1") });
  assert.equal(oembed.statusCode, 200);
  assert.ok(oembed.json().html.includes("/embed/profiles/u1"));
});

test("localized public metadata carries useful context without repeating profile titles", async t => {
  const app = await buildApp();
  t.after(() => app.close());
  const postPage = await app.inject({ url: "/s/posts/post1?lang=en" });
  assert.match(postPage.body, /property="og:title" content="Post by Ada \(@ada\)"/);
  assert.match(postPage.body, /property="og:description" content="hello embed · 2 likes · 1 reply · 3 reposts"/);
  assert.match(postPage.body, /property="article:author" content="https:\/\/web\.example\.test\/profile\/u1"/);
  assert.match(postPage.body, /property="og:image:alt" content="Post by Ada \(@ada\) · hello embed"/);
  assert.match(postPage.body, /property="og:locale" content="en_US"/);
  const profilePage = await app.inject({ url: "/s/profiles/u1?lang=en" });
  assert.match(profilePage.body, /property="og:title" content="Ada \(@ada\)"/);
  assert.match(profilePage.body, /property="og:description" content="bio text · 1 post · 4 followers · 5 following"/);
  assert.match(profilePage.body, /property="profile:username" content="ada"/);
  assert.match(profilePage.body, /<h1 dir="auto">Ada<\/h1>/);
  assert.doesNotMatch(profilePage.body, /location\.replace|<script/);
  const polish = await app.inject({ url: "/s/profiles/u1?lang=pl" });
  assert.match(polish.body, /property="og:locale" content="pl_PL"/);
  assert.match(polish.body, /Otwórz w incommon/);
  assert.match(polish.body, /&amp;format=json&amp;lang=pl/);
});

test("oEmbed resolves canonical local links only and respects dimensions", async t => {
  const app = await buildApp();
  t.after(() => app.close());
  for (const url of [SERVER + "/s/posts/post1", WEB + "/posts/post1", "/posts/post1"]) {
    const response = await app.inject({url: "/oembed?url=" + encodeURIComponent(url) + "&maxwidth=320&maxheight=220&lang=de"});
    assert.equal(response.statusCode, 200);
    const data = response.json();
    assert.equal(data.author_url, SERVER + "/s/profiles/u1");
    assert.equal(data.width, 320);
    assert.equal(data.height, 220);
    assert.ok(data.html.includes('height="220"') && data.html.includes('width="320"'));
    assert.ok(data.html.includes('referrerpolicy="no-referrer"'));
    assert.equal(data.thumbnail_url, SERVER + "/og/posts/post1.png?lang=de&v=3");
  }
  for (const raw of ["https://attacker.example.test/posts/post1", "//attacker.example.test/posts/post1",
    "https://api.example.test@attacker.example.test/posts/post1", "https://name@api.example.test/posts/post1",
    "https://api.example.test/posts/%2F", "javascript:/posts/post1"]) {
    const response = await app.inject({url: "/oembed?url=" + encodeURIComponent(raw)});
    assert.equal(response.statusCode, 404, raw);
  }
  for (const url of [WEB + "/profile/u1", WEB + "/users/by-username/ada", SERVER + "/s/users/ada"]) {
    const response = await app.inject({url:"/oembed?url=" + encodeURIComponent(url)});
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().title, "Ada (@ada)");
  }
  assert.deepEqual(parseOembedTarget("https://incommon.rocks/posts/visible", ["https://www.incommon.rocks"]), { kind:"post", id:"visible" });
  assert.equal(parseOembedTarget("https://evil.incommon.rocks/posts/visible", ["https://www.incommon.rocks"]), null);
});

test("embed presentation preserves distinct accessible identities, safe links and constrained resizing", async t => {
  const app = await buildApp();
  t.after(() => app.close());
  for (const theme of ["light", "dark", "auto"]) {
    const response = await app.inject({url:`/embed/posts/post1?theme=${theme}`});
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /<h1 dir="auto">Ada<\/h1>/);
    assert.match(response.body, /class="button" href="https:\/\/web\.example\.test\/posts\/post1"/);
    assert.match(response.body, /class="stats"/);
    assert.equal(response.headers["referrer-policy"], "no-referrer");
    const csp = response.headers["content-security-policy"] as string;
    // The renderer has one fixed, hash-authorized inline script. Inspect
    // this known template, not user HTML or a regex-based sanitizer.
    const scriptStart = response.body.indexOf("<script>");
    const scriptEnd = response.body.indexOf("</script>", scriptStart + "<script>".length);
    assert.ok(scriptStart >= 0 && scriptEnd > scriptStart);
    const script = response.body.slice(scriptStart + "<script>".length, scriptEnd);
    assert.ok(csp.includes(`script-src 'sha256-${createHash("sha256").update(script).digest("base64")}'`));
    assert.match(csp, /frame-ancestors \*/);
    assert.match(csp, /default-src 'none'/);
    assert.doesNotMatch(script, /location\.href|document\.cookie/);
  }
  const linkified = richTextHtml('<script>bad</script> <SCRIPT>upper</SCRIPT> https://safe.test/path?q=1&x=2 #hello @ada https://user:pass@bad.test/', WEB);
  assert.equal(linkified.toLowerCase().includes("<script"), false);
  assert.equal(linkified.includes('href="https://user:pass'), false);
  assert.match(linkified, /&lt;script&gt;bad/);
  assert.match(linkified, /&lt;SCRIPT&gt;upper/);
  assert.match(linkified, /href="https:\/\/safe\.test\/path\?q=1&amp;x=2"/);
  assert.match(linkified, /href="https:\/\/web\.example\.test\/search\?q=%23hello"/);
  assert.match(linkified, /href="https:\/\/web\.example\.test\/users\/by-username\/ada"/);
});

test("raster layouts stay bounded and distinct for long and multilingual copy", async () => {
  const exotic = 'Żółw <span foreground="green">مرحبا</span> Друзі ' + "e\u0301".repeat(220);
  const [postCard, profileCard] = await Promise.all([
    drawOgPng({ kind: "post", heading: exotic, subheading: "@turtle", body: exotic, tagline: "incommon" }),
    drawOgPng({ kind: "profile", heading: exotic, subheading: "@turtle", body: exotic, tagline: "incommon" }),
  ]);
  assert.notDeepEqual(postCard, profileCard);
  for (const picture of [postCard, profileCard]) {
    const { format, width, height } = await sharp(picture).metadata();
    assert.deepEqual({ format, width, height }, { format: "png", width: 1200, height: 630 });
    assert.ok(picture.length < 200_000, "keep a crawler-friendly payload bound");
  }
});

test("routing selects the preview service only for raw public deep links with known crawler agents", () => {
  type Rewrite = { source: string; has?: { type: string; key: string; value: string }[]; destination: { service: string } };
  const { rewrites }: { rewrites: Rewrite[] } = JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8"));
  function service(path: string, agent: string) {
    return rewrites.find(({ source, has }) =>
      new RegExp("^" + source + "$").test(path) && (has ?? []).every(condition =>
        condition.type === "header" && condition.key === "user-agent" && new RegExp("^" + condition.value + "$").test(agent),
      ),
    )?.destination.service;
  }
  for (const path of ["/posts/post1", "/posts/post1/", "/users/by-username/ada", "/profile/u1", "/profile/u1/", "/explore", "/tags/news", "/tags/%C5%BC%C3%B3%C5%82w"]) {
    assert.equal(service(path, "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)"), "server");
    assert.equal(service(path, "TelegramBot (like TwitterBot)"), "server");
    assert.equal(service(path, "Mozilla/5.0 Chrome/151.0.0.0"), "web");
    assert.equal(service(path, ""), "web");
  }
  for (const path of ["/messages", "/users/u1", "/assets/missing.js", "/posts/post1/other"]) {
    assert.equal(service(path, "Discordbot/2.0"), "web");
  }
  for (const path of ["/s/posts/post1", "/og/posts/post1.png", "/oembed"]) {
    assert.equal(service(path, ""), "server");
  }
});

test("post embed counts only currently public actors and eligible public replies; unknown counts are omitted", async t => {
  const actor = (id: string, patch: Record<string, unknown> = {}) => ({ ...post.author, id, username: id, ...patch });
  const reply = (id: string, patch: Record<string, unknown> = {}) => ({ ...replyFixture, id, ...patch });
  const rows = [
    reply("good"), reply("warned"), reply("labeled", { content: "[NSFW] example" }),
    reply("locked", { author: actor("locked", { isPrivate: true }) }),
    reply("paused", { author: actor("paused") }), reply("mismatch"), reply("private"),
    reply("unrelated", { parentId: "other" }), reply("removed", { deletedAt: new Date() }),
    reply("scheduled", { scheduledAt: new Date() }),
  ];
  const privateActors = [
    actor("locked", { isPrivate: true }), actor("paused"), actor("closing"),
    actor("suspended", { suspendedUntil: new Date("2099-01-01") }),
    actor("banned", { name: "https://pornhub.com/example" }),
  ];
  let overBudget = false;
  const app = publicApp({
    ...fakeDb(),
    post: {
      findUnique: async () => post,
      // Deliberately ignore database filters to test the JS visibility gate.
      findMany: async () => rows,
    },
    like: { findMany: async () => overBudget
      ? Array.from({ length: 1001 }, (_, n) => ({ user: actor("public" + n) }))
      : [actor("visible"), ...privateActors].map(user => ({ user })) },
    repost: { findMany: async () => [actor("visible"), actor("another"), ...privateActors].map(user => ({ user })) },
    accountState: { findMany: async () => [{ userId: "paused", deactivatedAt: new Date() }] },
    accountDeletion: { findMany: async () => [{ userId: "closing" }] },
    postMetaSocial: { findMany: async () => [post, ...rows].map(row => ({
      postId: row.id, authorId: row.id === "mismatch" ? "other" : row.author.id,
      visibility: row.id === "private" ? "friends" : "public",
      spoiler: false, contentWarning: row.id === "warned" ? "warning" : null,
      threadId: null, threadPosition: null, title: null,
    })) },
  });
  t.after(() => app.close());
  for (const url of ["/s/posts/post1?lang=en", "/embed/posts/post1?lang=en"]) {
    const result = await app.inject({ url });
    assert.equal(result.statusCode, 200);
    assert.ok(result.body.includes("1 like"));
    assert.ok(result.body.includes("1 reply"));
    assert.ok(result.body.includes("2 reposts"));
    for (const value of ["pornhub.com", "paused", "closing", "suspended", "warned"]) assert.ok(!result.body.includes(value));
  }
  overBudget = true;
  const limited = await app.inject({ url: "/s/posts/post1?lang=en" });
  assert.equal(limited.statusCode, 200);
  assert.match(limited.body, /property="og:description" content="hello embed · 1 reply · 2 reposts"/);
  assert.doesNotMatch(limited.body, /1,001 likes|1,000 likes/);
});

test("post avatars and media are rendered only from the verified raster port, with no external browser request", async t => {
  const avatar = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#f15d42" } }).png().toBuffer();
  const url = "https://first-party-assets.example.test/uploads/u1/123e4567-e89b-12d3-a456-426614174000.png";
  const mediaUrl = "https://first-party-assets.example.test/uploads/u1/123e4567-e89b-12d3-a456-426614174001.png";
  const calls: Array<{ url: string | null; ownerId: string; kind: string }> = [];
  const current = { ...post, imageUrl: mediaUrl, author: { ...post.author, image: url } };
  const app = publicApp({ ...fakeDb(), post: { findUnique: async () => current, findMany: async () => [] } }, async input => {
    calls.push(input);
    return avatar;
  });
  t.after(() => app.close());
  for (const endpoint of ["/s/posts/post1", "/embed/posts/post1"]) {
    const response = await app.inject({ url: endpoint });
    assert.equal(response.statusCode, 200);
    assert.match(response.body, /src="data:image\/png;base64,/);
    assert.ok(!response.body.includes(url));
    assert.ok(!response.body.includes(mediaUrl));
  }
  const share = await app.inject({ url: "/s/posts/post1" });
  assert.match(String(share.headers["content-security-policy"]), /img-src 'self' data:;/);
  const embedded = await app.inject({ url: "/embed/posts/post1" });
  assert.match(String(embedded.headers["content-security-policy"]), /img-src data:;/);
  const png = await app.inject({ url: "/og/posts/post1.png" });
  assert.equal(png.statusCode, 200);
  assert.equal(png.headers["content-type"], "image/png");
  const { width, height } = await sharp(png.rawPayload).metadata();
  assert.deepEqual({ width, height }, { width: 1200, height: 630 });
  assert.ok(calls.some(call => call.kind === "post" && call.url === mediaUrl && call.ownerId === "u1"));
  assert.ok(calls.some(call => call.kind === "avatar" && call.url === url && call.ownerId === "u1"));
});

test("a post or avatar revoked during the raster operation cannot return stale PNG or HTML", async t => {
  const avatar = await sharp({ create: { width: 96, height: 96, channels: 3, background: "#f15d42" } }).png().toBuffer();
  const url = "https://first-party-assets.example.test/uploads/u1/123e4567-e89b-12d3-a456-426614174000.png";
  let revoked = false;
  const db = {
    ...fakeDb(),
    post: {
      findUnique: async () => ({ ...post, author: { ...post.author, image: url, isPrivate: revoked } }),
      findMany: async () => [],
    },
  };
  const app = publicApp(db, async () => { revoked = true; return avatar; });
  t.after(() => app.close());
  for (const endpoint of ["/og/posts/post1.png", "/s/posts/post1", "/embed/posts/post1"]) {
    revoked = false;
    const result = await app.inject({ url: endpoint });
    assert.equal(result.statusCode, 404, endpoint);
    assert.equal(result.headers["cache-control"], "no-store");
    assert.ok(!result.body.includes("hello embed"));
    assert.ok(!result.body.includes("data:image/png;base64,"));
  }
});


test("busy public post PNG drops unstable counts without returning stale content or a 404", async t => {
  let reads = 0;
  let privateAfterRender = false;
  const db = fakeDb();
  const app = publicApp({
    ...db,
    post: {
      ...db.post,
      findUnique: async () => ({ ...post, author: { ...post.author, isPrivate: privateAfterRender && reads >= 3 } }),
    },
    like: { findMany: async () => Array.from({ length: ++reads }, (_, n) => ({
      user: { ...post.author, id: "actor" + n },
    })) },
  });
  t.after(() => app.close());
  const png = await app.inject({ url: "/og/posts/post1.png" });
  assert.equal(png.statusCode, 200);
  assert.equal(reads, 4);
  assert.equal(png.headers["content-type"], "image/png");
  reads = 0;
  privateAfterRender = true;
  const revoked = await app.inject({ url: "/og/posts/post1.png" });
  assert.equal(revoked.statusCode, 404);
});

test("shared preview IP budget denies before touching post data", async t => {
  let queries = 0;
  let allowed = true;
  const db = fakeDb();
  const app = publicApp({
    ...db,
    post: { ...db.post, findUnique: async () => { queries++; return post; } },
  }, undefined, async ip => { assert.ok(ip); return allowed; });
  t.after(() => app.close());
  for (const url of ["/s/posts/post1", "/embed/posts/post1", "/og/posts/post1.png"]) {
    allowed = false;
    const denied = await app.inject({ url });
    assert.equal(denied.statusCode, 429);
    assert.equal(denied.headers["retry-after"], "60");
    assert.equal(denied.headers["cache-control"], "no-store");
  }
  assert.equal(queries, 0);
  allowed = true;
  assert.equal((await app.inject({ url: "/s/posts/post1" })).statusCode, 200);
  assert.ok(queries > 0);
});
