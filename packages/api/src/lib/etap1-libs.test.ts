import assert from "node:assert/strict";
import { test } from "node:test";

import { gifSearchUrl, parseGiphyResults, parseTenorResults, readGifConfig, searchGifs } from "./gif";
import { isAllowedPushEndpoint, readVapidConfig, sendPush } from "./push";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/etap1-libs.test.ts

test("gif config prefers Tenor, falls back to Giphy, else null", () => {
  assert.equal(readGifConfig({}), null);
  assert.deepEqual(readGifConfig({ GIPHY_API_KEY: "g" }), { provider: "giphy", apiKey: "g" });
  assert.deepEqual(readGifConfig({ TENOR_API_KEY: "t", GIPHY_API_KEY: "g" }), {
    provider: "tenor",
    apiKey: "t",
  });
});

test("searchGifs without a key reports configured:false", async () => {
  assert.deepEqual(await searchGifs("cat", { config: null }), { configured: false, items: [] });
});

test("tenor/giphy payloads normalize, skipping broken rows", () => {
  assert.deepEqual(
    parseTenorResults({
      results: [
        {
          id: "1",
          content_description: "cat",
          media_formats: { gif: { url: "https://x/cat.gif" }, tinygif: { url: "https://x/t.gif" } },
        },
        { id: "2", media_formats: {} },
      ],
    }),
    [{ id: "1", title: "cat", url: "https://x/cat.gif", previewUrl: "https://x/t.gif" }],
  );
  assert.deepEqual(
    parseGiphyResults({
      data: [{ id: "9", rating: "g", title: "dog", images: { original: { url: "https://y/dog.gif" } } }],
    }),
    [{ id: "9", title: "dog", url: "https://y/dog.gif", previewUrl: "https://y/dog.gif" }],
  );
});

test("vapid config needs all three values", () => {
  assert.equal(readVapidConfig({ VAPID_PUBLIC_KEY: "a" }), null);
  assert.deepEqual(
    readVapidConfig({
      VAPID_PUBLIC_KEY: "a",
      VAPID_PRIVATE_KEY: "b",
      VAPID_SUBJECT: "mailto:x@example.com",
    }),
    { publicKey: "a", privateKey: "b", subject: "mailto:x@example.com" },
  );
});

test("sendPush maps 410 to gone and success to ok", async () => {
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/1", p256dh: "k", auth: "a" };
  const config = { publicKey: "a", privateKey: "b", subject: "mailto:x@example.com" };
  assert.deepEqual(
    await sendPush(subscription, { title: "t", body: "b" }, { config: null }),
    { ok: false, gone: false, error: "push not configured" },
  );
  assert.deepEqual(
    await sendPush(subscription, { title: "t", body: "b" }, { config, send: async () => ({}) }),
    { ok: true },
  );
  const gone = await sendPush(
    subscription,
    { title: "t", body: "b" },
    {
      config,
      send: async () => {
        throw Object.assign(new Error("gone"), { statusCode: 410 });
      },
    },
  );
  assert.equal(gone.ok, false);
  if (!gone.ok) assert.equal(gone.gone, true);
});

test("GIF searches request strict ratings and drop restricted previews, unrated or higher-rated results", async () => {
  const tenor = { provider: "tenor", apiKey: "test" } as const;
  const giphy = { provider: "giphy", apiKey: "test" } as const;
  assert.equal(new URL(gifSearchUrl(tenor, "cats", 10)).searchParams.get("contentfilter"), "high");
  assert.equal(new URL(gifSearchUrl(giphy, "cats", 10)).searchParams.get("rating"), "g");
  let sent = false;
  const rejected = await searchGifs("https://pornhub.com/", {
    config: tenor, fetchFn: async () => { sent = true; throw new Error("unexpected request"); },
  });
  assert.equal(sent, false);
  assert.deepEqual(rejected.items, []);
  const gif = { url: "https://cdn.example.test/cat.gif" };
  const explicit = { url: "https://pornhub.com/fixture" };
  assert.deepEqual(parseTenorResults({ results: [
    { id: "test", media_formats: { gif, tinygif: explicit } },
  ] }), []);
  assert.deepEqual(parseGiphyResults({ data: [
    { id: "higher", rating: "r", images: { original: gif } },
    { id: "missing", images: { original: gif } },
    { id: "bad-preview", rating: "g", images: { original: gif, preview_gif: explicit } },
  ] }), []);
});

test("push endpoint allowlist covers the browser push providers only", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://android.googleapis.com/gcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/Qabc",
    "https://db5p.notify.windows.com/?token=abc",
    "https://wns2-db5p.notify.windows.com/?token=abc",
  ]) {
    assert.equal(isAllowedPushEndpoint(endpoint, {}), true, endpoint);
  }
  for (const endpoint of [
    "https://push.example/1",
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com.evil.example/fcm/send/abc",
    "https://evilfcm.googleapis.com/fcm/send/abc",
    "https://user:pass@fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abc",
    "https://169.254.169.254/latest/meta-data",
    "https://localhost:3000/trpc",
    "not a url",
  ]) {
    assert.equal(isAllowedPushEndpoint(endpoint, {}), false, endpoint);
  }
  // Operator extension for self-hosted push distributors.
  assert.equal(
    isAllowedPushEndpoint("https://push.example.org/up/1", { PUSH_ALLOWED_HOSTS: "push.example.org" }),
    true,
  );
  assert.equal(
    isAllowedPushEndpoint("https://a.push.example.org/up/1", { PUSH_ALLOWED_HOSTS: "*.push.example.org" }),
    true,
  );
});

test("sendPush refuses a non-allowlisted endpoint without sending", async () => {
  let sent = false;
  const result = await sendPush(
    { endpoint: "https://169.254.169.254/latest/meta-data", p256dh: "k", auth: "a" },
    { title: "t", body: "b" },
    {
      config: { publicKey: "a", privateKey: "b", subject: "mailto:x@example.com" },
      send: async () => {
        sent = true;
      },
    },
  );
  assert.equal(sent, false);
  assert.deepEqual(result, { ok: false, gone: true, error: "push endpoint not allowed" });
});
