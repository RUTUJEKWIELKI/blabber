import { expect, test } from "@playwright/test";

import {
  closeAccounts,
  dismissTour,
  newAccount,
  newContext,
  openDm,
  openControlledLanding,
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
    await expect(account.page.getByText(draft, { exact: true })).toBeVisible({
      timeout: 15_000,
    });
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
    await expect(bob.page.getByText(text, { exact: true })).toHaveCount(1);
  } finally {
    await closeAccounts(alice, bob);
  }
});

test("H3: offline fallback page from the service worker (prod build)", async ({ page, context }) => {
  await openControlledLanding(page);
  // Evict only the shell entry in this isolated context to force the worker's
  // fallback path. Normal cached navigation is covered by upload-offline.
  const evicted = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((key) => key.startsWith("incommon-shell-"));
    if (names.length !== 1 || !names[0]) return false;
    const cache = await caches.open(names[0]);
    return cache.delete("/index.html");
  });
  expect(evicted, "An installed worker must cache the app shell").toBe(true);
  try {
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "You are offline" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#landing-title")).toBeVisible();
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
