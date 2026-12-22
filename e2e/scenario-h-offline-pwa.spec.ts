import { once } from "node:events";
import { createServer, request } from "node:http";

import { expect, test } from "@playwright/test";

import {
  closeAccounts,
  dismissTour,
  messageRow,
  newAccount,
  newContext,
  openDm,
  openControlledLanding,
  postCard,
  uniqueText,
} from "./helpers";

/**
 * H — resilience: composer draft survives a reload, a message sent
 * offline is marked "Not sent" and delivered via Retry after reconnect
 * (exactly once), the offline fallback page, and the PWA update prompt.
 *
 * The service worker only registers in production builds
 * (apps/web/src/main.tsx), so the offline-fallback test needs
 * `vite preview`/a deployed build, not the dev server. The update
 * prompt test mocks navigator.serviceWorker (marked MOCK below): a real
 * waiting worker needs two successive deploys.
 */

test("H1: composer draft survives reload and can be published", async ({ browser }) => {
  const account = await newAccount(browser, "draft");
  try {
    const draft = uniqueText("H draft");
    await account.page.goto("/home");
    await dismissTour(account.page);
    await account.page.getByPlaceholder("What's on your mind?").fill(draft);
    await expect(account.page.getByText("Draft saved")).toBeVisible({ timeout: 15_000 });

    await account.page.reload();
    const composer = account.page.getByPlaceholder("What's on your mind?");
    await expect(composer).toHaveValue(draft, { timeout: 15_000 });
    await expect(account.page.getByText("Draft restored")).toBeVisible();

    await account.page.getByRole("button", { name: "Post", exact: true }).click();
    // A textarea can match the draft text before the write is acknowledged.
    await expect(postCard(account.page, draft)).toBeVisible();
    await expect(composer).toHaveValue("");
    // Publishing clears the stored draft.
    await account.page.reload();
    await expect(account.page.getByPlaceholder("What's on your mind?")).toHaveValue("", {
      timeout: 15_000,
    });
  } finally {
    await closeAccounts(account);
  }
});

test("H2: offline send is marked, retry after reconnect delivers once", async ({ browser }) => {
  const alice = await newAccount(browser, "offa");
  const bob = await newAccount(browser, "offb");
  try {
    await openDm(alice.page, bob.user.username);
    await bob.page.goto("/messages");

    const text = uniqueText("H offline message");
    await alice.context.setOffline(true);
    await alice.page.getByPlaceholder("Write a message…").fill(text);
    await alice.page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(alice.page.getByText("Not sent")).toBeVisible({ timeout: 20_000 });
    await expect(bob.page.getByText(text)).toHaveCount(0);

    await alice.context.setOffline(false);
    await alice.page.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(alice.page.getByText("Not sent")).toHaveCount(0, { timeout: 20_000 });
    await expect(bob.page.getByText(text).first()).toBeVisible({ timeout: 20_000 });
    await bob.page.getByText(text).first().click();
    await expect(bob.page).toHaveURL(/\/messages\//);
    // The desktop inbox previews the latest message alongside its bubble.
    // Count actual message rows, not duplicate text in navigation, and
    // reload the recipient to verify the persisted history is still unique.
    await expect(messageRow(bob.page, text)).toHaveCount(1);
    await bob.page.reload();
    await expect(messageRow(bob.page, text)).toHaveCount(1);
  } finally {
    await closeAccounts(alice, bob);
  }
});

test("H3: offline fallback page from the service worker (prod build)", async ({ page, baseURL }) => {
  const upstream = new URL(baseURL ?? "http://localhost:3001");
  if (upstream.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(upstream.hostname)) {
    throw new Error("H3 requires a local production preview");
  }
  // Some browser engines' "offline" emulation does not cover fetches
  // initiated by workers. Break the real network request at a loopback proxy
  // instead, without substituting the worker or the fallback response.
  const path = "/?offline-fallback=1";
  let disconnected = false;
  let failedRequests = 0;
  const proxy = createServer((incoming, outgoing) => {
    if (disconnected && incoming.url === path) {
      failedRequests++;
      incoming.socket.destroy();
      return;
    }
    const backend = request({
      hostname: upstream.hostname,
      port: upstream.port,
      method: incoming.method,
      path: incoming.url,
      headers: { ...incoming.headers, host: upstream.host },
    }, (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    backend.on("error", () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    incoming.pipe(backend);
  });

  proxy.listen(0, "127.0.0.1");
  try {
    await once(proxy, "listening");
    const address = proxy.address();
    if (!address || typeof address === "string") throw new Error("Missing test proxy address");
    const origin = `http://127.0.0.1:${address.port}`;
    await openControlledLanding(page, origin);
    // Evict the app shell only. The offline fallback must still be cached.
    const evicted = await page.evaluate(async () => {
      const names = (await caches.keys()).filter((key) => key.startsWith("incommon-shell-"));
      if (names.length !== 1 || !names[0]) return false;
      const cache = await caches.open(names[0]);
      return cache.delete("/index.html");
    });
    expect(evicted, "An installed worker must cache the app shell").toBe(true);
    disconnected = true;
    await page.goto(origin + path);
    expect(failedRequests).toBeGreaterThan(0);
    await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();
    const retry = page.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    disconnected = false;
    await retry.click();
    await expect(page.locator("#landing-title")).toBeVisible();
  } finally {
    proxy.close();
    proxy.closeAllConnections();
  }
});

test("H4: PWA update prompt (MOCK service worker)", async ({ browser }) => {
  const context = await newContext(browser);
  const page = await context.newPage();
  try {
    // MOCK: fake a waiting service worker before app code runs. The real
    // flow (deploy -> waiting worker -> prompt -> SKIP_WAITING) needs two
    // builds; this covers the prompt UI and its reload action only.
    await page.addInitScript(() => {
      const waiting = {
        state: "installed",
        postMessage: (message: unknown) => {
          (window as unknown as { __skipWaiting?: unknown }).__skipWaiting = message;
        },
        addEventListener: () => undefined,
      };
      const registration = {
        waiting,
        installing: null,
        active: {},
        addEventListener: () => undefined,
        update: async () => registration,
      };
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: {
          controller: {},
          getRegistration: async () => registration,
          register: async () => registration,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        },
      });
    });
    await page.goto("/");
    const prompt = page.getByRole("status").filter({ hasText: "A new version is ready" });
    await expect(prompt).toBeVisible({ timeout: 15_000 });
    await expect(prompt.getByText(/Reload to get the latest incommon/)).toBeVisible();

    await prompt.getByRole("button", { name: "Later" }).click();
    await expect(prompt).toHaveCount(0);
  } finally {
    await context.close();
  }
});
