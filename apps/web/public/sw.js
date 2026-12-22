/* incommon service worker: app-shell cache only.
   Navigations are network-first with an offline fallback; API, tRPC and
   auth traffic is never cached. Bump CACHE_VERSION to invalidate. */
const CACHE_VERSION = "v4";
const CACHE_NAME = `incommon-shell-${CACHE_VERSION}`;
const SHELL_URLS = [
  "/",
  "/index.html",
  "/offline.html",
  "/offline.css",
  "/offline.js",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icon.svg",
  "/icon-maskable.svg",
];

self.addEventListener("install", (event) => {
  // No skipWaiting here (Etap Beta 7): a new worker waits until the user
  // accepts the in-app update prompt, which posts SKIP_WAITING below.
  // First install still activates immediately (no previous controller).
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)));
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith("incommon-shell-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isNeverCached(url) {
  return (
    /^\/(?:api|rss|feed|og|oembed|link-preview|docs|events|health)(?:\/|$)/.test(url.pathname) ||
    url.pathname === "/docs.md" ||
    url.pathname === "/sitemap.xml" ||
    url.pathname.startsWith("/trpc") ||
    url.pathname.startsWith("/s/") ||
    url.pathname.startsWith("/embed")
  );
}

function canStore(response) {
  return response.status === 200 && !response.redirected &&
    !/\b(?:no-store|private)\b/i.test(response.headers.get("cache-control") || "");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cross-origin requests (the API server) and dynamic routes bypass the cache.
  if (url.origin !== self.location.origin || isNeverCached(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // A navigation is not necessarily the app shell. Caching a feed,
          // docs page or share as index.html could replay it offline.
          if ((url.pathname === "/" || url.pathname === "/index.html") &&
              !url.search && canStore(response) &&
              /^text\/html\b/i.test(response.headers.get("content-type") || "")) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          return (await cache.match("/index.html")) || cache.match("/offline.html");
        }),
    );
    return;
  }

  // Static assets: cache-first, then network (and remember hashed build assets).
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => cache.match(request)).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (canStore(response) && !url.search && (url.pathname.startsWith("/assets/") || SHELL_URLS.includes(url.pathname))) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});

/* Web Push (Etap 1): payload {title, body, url, tag} from the server
   worker's push-send job. Clicking focuses an open tab or opens the URL. */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "incommon";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icon.svg",
      badge: "/favicon.svg",
      tag: data.tag || undefined,
      data: { url: data.url || "/messages" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/messages";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          if ("navigate" in client) client.navigate(url);
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
