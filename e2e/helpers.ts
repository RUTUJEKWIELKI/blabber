import { createHmac } from "node:crypto";

import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

/**
 * Shared E2E helpers (RC1). Selectors are grounded in the real UI:
 * English i18n strings (apps/web/src/lib/i18n/en.ts), aria-labels and
 * roles from the components. Every context/page is pinned to English via
 * the app's own preference key (`incommon:language`, lib/preferences.ts)
 * before any app code runs, so text selectors are stable regardless of
 * the runner's locale. The beta tour is pre-dismissed through its
 * documented localStorage fallback (`incommon:beta7-tour`, lib/beta7.ts)
 * so it never covers the UI under test.
 */

export type E2EUser = {
  name: string;
  username: string;
  email: string;
  password: string;
};

export type Account = { context: BrowserContext; page: Page; user: E2EUser };

let counter = 0;

export function uniqueUser(prefix = "e2e"): E2EUser {
  counter += 1;
  const suffix = `${Date.now().toString(36)}${counter}${Math.floor(Math.random() * 1e4)}`;
  return {
    name: `E2E ${prefix} ${suffix}`,
    // Sign-up username rule: 3-20 chars, letters/numbers/underscores.
    username: `${prefix}_${suffix}`.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 20),
    email: `${prefix}-${suffix}@example.test`,
    password: "E2e-password-123!",
  };
}

export function uniqueText(label: string): string {
  counter += 1;
  return `${label} ${Date.now().toString(36)}-${counter}`;
}

/** Init script: pin language/theme + dismiss the beta tour before app JS. */
export function preferenceScript() {
  return (args: { language: string; theme: string }) => {
    try {
      window.localStorage.setItem("incommon:language", args.language);
      window.localStorage.setItem("vite-ui-theme", args.theme);
      window.localStorage.setItem(
        "incommon:beta7-tour",
        JSON.stringify({ step: 0, dismissed: true, completed: true }),
      );
    } catch {
      // Storage unavailable: app falls back to navigator language.
    }
  };
}

const prepared = new WeakSet<Page>();

/** Pin English (and light theme) on a page from the default fixture. */
export async function preparePage(page: Page, language = "en"): Promise<void> {
  if (prepared.has(page)) return;
  prepared.add(page);
  await page.addInitScript(preferenceScript(), { language, theme: "light" });
}

/** The first load registers the production worker; wait for its cache and client claim. */
export async function openControlledLanding(page: Page, url = "/"): Promise<void> {
  await preparePage(page);
  await page.goto(url);
  await expect(page.locator("#landing-title")).toBeVisible();
  await expect.poll(
    () => page.evaluate(() => {
      const worker = navigator.serviceWorker?.controller;
      return worker?.state === "activated" && worker.scriptURL === new URL("/sw.js", location.origin).href;
    }),
    { message: "Expected the production /sw.js to control the landing page" },
  ).toBe(true);
}

/** New isolated context (own cookies/storage) pinned to English. */
export async function newContext(
  browser: Browser,
  options: Parameters<Browser["newContext"]>[0] = {},
): Promise<BrowserContext> {
  const context = await browser.newContext({ locale: "en-US", ...options });
  // Best-effort: WebKit/Firefox reject some of these permission names.
  await context
    .grantPermissions(["camera", "microphone", "notifications"])
    .catch(() => undefined);
  await context.addInitScript(preferenceScript(), { language: "en", theme: "light" });
  return context;
}

/** Dismiss the beta tour if it still shows (e.g. remote state wins). */
export async function dismissTour(page: Page): Promise<void> {
  const skip = page.getByRole("button", { name: "Skip the tour" });
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

export async function register(
  page: Page,
  user: E2EUser = uniqueUser(),
  options: { inviteCode?: string; keepOnboarding?: boolean } = {},
): Promise<E2EUser> {
  await preparePage(page);
  const invite = options.inviteCode ? `?invite=${encodeURIComponent(options.inviteCode)}` : "";
  await page.goto(`/register${invite}`);
  await page.getByLabel("Name", { exact: true }).fill(user.name);
  await page.getByLabel("Username", { exact: true }).fill(user.username);
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  if (options.inviteCode) {
    const inviteField = page.getByLabel("Beta invite code");
    await expect(inviteField).toBeVisible();
    await inviteField.fill(options.inviteCode);
    await expect(page.getByText("This code works.")).toBeVisible({ timeout: 15_000 });
  }
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByLabel("Confirm password").fill(user.password);
  await page.getByRole("button", { name: "Sign Up", exact: true }).click();
  await expect(page).toHaveURL(/\/(home|onboarding)/, { timeout: 20_000 });
  if (options.keepOnboarding) {
    await expect(page.getByRole("button", { name: "Skip for now", exact: true })).toBeVisible({ timeout: 20_000 });
    return user;
  }
  // /home renders briefly while the new account's interests are loading.
  // Wait for the actual first-run page before using any signed-in route.
  await page.getByRole("button", { name: "Skip for now", exact: true }).click({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/home/, { timeout: 20_000 });
  await dismissTour(page);
  return user;
}

export async function login(page: Page, user: Pick<E2EUser, "email" | "password">): Promise<void> {
  await preparePage(page);
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(/\/(home|onboarding)/, { timeout: 20_000 });
  await dismissTour(page);
}

/** Register a fresh account in its own browser context. */
export async function newAccount(browser: Browser, prefix: string): Promise<Account> {
  const context = await newContext(browser);
  const page = await context.newPage();
  const user = await register(page, uniqueUser(prefix));
  return { context, page, user };
}

export async function closeAccounts(...accounts: Account[]): Promise<void> {
  await Promise.all(accounts.map((a) => a.context.close().catch(() => undefined)));
}

/** Skip with a concrete, actionable env reason (never a bare skip). */
export function requireEnv(name: string, hint: string): string {
  const value = process.env[name];
  test.skip(!value, `${name} not set — ${hint}`);
  return value as string;
}

/* ------------------------------------------------------------------ */
/* Mailpit (verification / password-reset links)                       */
/* ------------------------------------------------------------------ */

type MailpitMessage = { ID: string; Subject?: string };

/**
 * Poll Mailpit's REST API for the newest message to `email` and return
 * the first link matching `linkPattern`. Requires MAILPIT_URL
 * (e.g. http://localhost:8025) and SMTP pointed at Mailpit on the server.
 */
export async function waitForMailLink(
  email: string,
  linkPattern: RegExp,
  timeoutMs = 30_000,
): Promise<string> {
  const base = requireEnv(
    "MAILPIT_URL",
    "start Mailpit and point server SMTP_HOST/SMTP_PORT at it (docs/rc1-e2e.md)",
  ).replace(/\/$/, "");
  const deadline = Date.now() + timeoutMs;
  let lastError = "no message yet";
  while (Date.now() < deadline) {
    try {
      const search = await fetch(
        `${base}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=5`,
      );
      if (!search.ok) throw new Error(`Mailpit search HTTP ${search.status}`);
      const data = (await search.json()) as { messages?: MailpitMessage[] };
      for (const message of data.messages ?? []) {
        const res = await fetch(`${base}/api/v1/message/${message.ID}`);
        if (!res.ok) continue;
        const body = (await res.json()) as { HTML?: string; Text?: string };
        const haystack = `${body.HTML ?? ""}\n${body.Text ?? ""}`.replace(/&amp;/g, "&");
        const links = haystack.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
        const link = links.find((candidate) => linkPattern.test(candidate));
        if (link) return link;
      }
      lastError = `no link matching ${linkPattern} for ${email} yet`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Mailpit: timed out waiting for mail to ${email} (${lastError})`);
}

/* ------------------------------------------------------------------ */
/* Beta invite + admin seed                                            */
/* ------------------------------------------------------------------ */

/**
 * Admin account from seed env: E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD.
 * The server must list the email in ADMIN_EMAILS (docs/admin.md).
 * Logs in, or registers on first run (before invite-only is enabled,
 * or with a multi-use E2E_INVITE_CODE).
 */
export async function adminAccount(browser: Browser): Promise<Account> {
  const email = requireEnv(
    "E2E_ADMIN_EMAIL",
    "seed an admin: set ADMIN_EMAILS on the server and E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD here",
  );
  const password = requireEnv("E2E_ADMIN_PASSWORD", "password for E2E_ADMIN_EMAIL");
  const context = await newContext(browser);
  const page = await context.newPage();
  const user: E2EUser = { name: "E2E Admin", username: "e2e_admin", email, password };
  try {
    await login(page, user);
  } catch {
    await register(page, user, { inviteCode: process.env.E2E_INVITE_CODE });
    // The bootstrap grant requires an independently verified mailbox.
    await page.goto(await waitForMailLink(email, /\/verify-email\?/i));
  }
  return { context, page, user };
}

/** Route navigation is grouped links on desktop and a native section chooser on mobile. */
export async function selectAdminSection(page: Page, name: string) {
  const nav = page.getByRole("navigation", { name: "Admin panel", exact: true });
  await expect(nav).toBeVisible();
  const chooser = nav.getByRole("combobox");
  if (await chooser.isVisible()) await chooser.selectOption({ label: name });
  else await nav.getByRole("link", { name, exact: true }).click();
}

/**
 * A fresh beta invite code: E2E_INVITE_CODE if provided (must have a use
 * left), otherwise created through the admin panel Beta tab.
 */
export async function obtainInviteCode(browser: Browser): Promise<string> {
  if (process.env.E2E_INVITE_CODE) return process.env.E2E_INVITE_CODE;
  const admin = await adminAccount(browser);
  try {
    const { page } = admin;
    await page.goto("/admin");
    await selectAdminSection(page, "Beta");
    const label = uniqueText("e2e-invite");
    await page.getByLabel(/Label \(optional\)/).fill(label);
    await page.getByLabel(/Max uses/).fill("5");
    await page.getByRole("button", { name: "Create code" }).click();
    const row = page.locator("li, tr, div").filter({ hasText: label }).last();
    await expect(row).toContainText(/BETA-[A-Z2-9]{5}-[A-Z2-9]{5}/, { timeout: 15_000 });
    const text = (await row.textContent()) ?? "";
    const code = text.match(/BETA-[A-Z2-9]{5}-[A-Z2-9]{5}/)?.[0];
    if (!code) throw new Error(`Invite code not found in admin Beta tab row: ${text}`);
    return code;
  } finally {
    await admin.context.close();
  }
}

/** Two-step admin ConfirmButton: first click arms ("Confirm?"), second runs. */
export async function confirmAdminAction(scope: Locator, label: string): Promise<void> {
  await scope.getByRole("button", { name: label, exact: true }).click();
  await scope.getByRole("button", { name: "Confirm?", exact: true }).click();
}

/* ------------------------------------------------------------------ */
/* Posts                                                               */
/* ------------------------------------------------------------------ */

export function postCard(page: Page, text: string): Locator {
  return page.locator("article").filter({ hasText: text }).first();
}

export async function publishPost(page: Page, text: string): Promise<void> {
  await page.goto("/home");
  await dismissTour(page);
  const editor = page.getByRole("textbox", { name: "Write a post", exact: true });
  const form = page.locator("form").filter({ has: editor });
  await editor.fill(text);
  await form.getByRole("button", { name: "Post", exact: true }).click();
  await expect(postCard(page, text)).toBeVisible({ timeout: 15_000 });
}

export async function reportPost(page: Page, text: string, details: string): Promise<void> {
  const card = postCard(page, text);
  await card.getByRole("button", { name: "More post actions" }).click();
  await page.getByRole("menuitem", { name: "Report post", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Report post" });
  await expect(dialog).toBeVisible();
  // This is a custom combobox, not a native <select>.
  await expect(dialog.getByRole("combobox")).toContainText("Spam");
  await dialog.getByLabel("Details (optional)").fill(details);
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByText("Report sent. Thank you.")).toBeVisible();
  await expect(dialog).not.toBeVisible();
}

export async function gotoProfile(page: Page, username: string): Promise<void> {
  await page.goto(`/users/by-username/${username}`);
  const profile = page.getByRole("region", { name: /'s profile$/ });
  await expect(profile.getByText(`@${username}`, { exact: true })).toBeVisible({ timeout: 15_000 });
}

/* ------------------------------------------------------------------ */
/* Chat                                                                */
/* ------------------------------------------------------------------ */

/** Open (or create) the DM with `username` from their profile. */
export async function openDm(page: Page, username: string): Promise<void> {
  await gotoProfile(page, username);
  await page.getByRole("button", { name: "Message", exact: true }).click();
  await expect(page).toHaveURL(/\/messages\//, { timeout: 15_000 });
  await expect(page.getByPlaceholder("Write a message…")).toBeVisible({ timeout: 15_000 });
}

export async function sendChat(
  page: Page,
  text: string,
  submit: "button" | "enter" = "button",
): Promise<void> {
  const editor = page.getByRole("textbox", { name: "Write a message…", exact: true });
  await editor.fill(text);
  if (submit === "enter") await editor.press("Enter");
  else await page.getByRole("button", { name: "Send", exact: true }).click();

  // A draft, an optimistic bubble and an inbox preview can all show the
  // same text. Wait for the thread to acknowledge the send before navigating.
  await expect(messageRow(page, text).getByRole("status")).toHaveText(/^(Sent|Delivered|Read)$/, {
    timeout: 15_000,
  });
}

/** Match only the message itself, not another message's quoted preview. */
export function messageRow(page: Page, text: string): Locator {
  return page.locator("[data-chat-message]").filter({
    has: page.locator(".thread-message-text").getByText(text, { exact: true }),
  });
}

export async function messageMenuAction(page: Page, text: string, action: string): Promise<void> {
  const row = messageRow(page, text);
  await row.getByRole("button", { name: "More options", exact: true }).click();
  await page
    .getByRole("menu", { name: "Message actions" })
    .getByRole("menuitem", { name: action, exact: true })
    .click();
}

export async function conversationAction(page: Page, action: string): Promise<void> {
  const direct = page.getByRole("button", { name: action, exact: true });
  const more = page.getByRole("button", { name: "Conversation actions", exact: true });
  await expect(direct.or(more).filter({ visible: true }).first()).toBeVisible();
  if (await direct.isVisible()) {
    await direct.click();
  } else {
    await more.click();
    await page.getByRole("menu", { name: "Conversation actions", exact: true })
      .getByRole("menuitem", { name: action, exact: true }).click();
  }
}

/* ------------------------------------------------------------------ */
/* Settings toggles                                                    */
/* ------------------------------------------------------------------ */

export function settingToggle(page: Page, label: string): Locator {
  return page.getByRole("switch", { name: label, exact: true });
}

/* ------------------------------------------------------------------ */
/* TOTP (own implementation, no dependency)                            */
/* ------------------------------------------------------------------ */

function base32Decode(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = secret.replace(/[\s=-]+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index === -1) throw new Error(`Invalid base32 character in TOTP secret: ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP, SHA-1, 30 s step, 6 digits (Better Auth defaults). */
export function totpCode(secret: string, at: Date = new Date()): string {
  const counterValue = Math.floor(at.getTime() / 30_000);
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counterValue));
  const digest = createHmac("sha1", base32Decode(secret)).update(counterBuffer).digest();
  const offset = (digest[digest.length - 1] as number) & 0x0f;
  const binary =
    (((digest[offset] as number) & 0x7f) << 24) |
    (((digest[offset + 1] as number) & 0xff) << 16) |
    (((digest[offset + 2] as number) & 0xff) << 8) |
    ((digest[offset + 3] as number) & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function totpSecretFromUri(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret");
  if (!secret) throw new Error(`No secret in TOTP URI: ${uri}`);
  return secret;
}

/** 1x1 transparent PNG for upload tests. */
export const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=",
  "base64",
);
