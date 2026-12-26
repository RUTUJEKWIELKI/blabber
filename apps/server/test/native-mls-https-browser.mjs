// Real built application documents under the configured CSP, authenticated
// Fastify/Pg/object-storage fixture, actual previous root worker and Wire MLS.
// This is an HTTPS loopback acceptance test, not a deployed Vercel test.
import assert from "node:assert/strict";
import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
const off = env.NATIVE_MLS_HTTPS_FLAGS_OFF === "1";
const origin = "https://localhost:3001";
assert.equal(env.NATIVE_MLS_LOCAL_HTTPS_SMOKE, "1");
assert.equal(env.NODE_ENV, "test");
assert.equal(env.CI, "true");
assert.equal(env.BETTER_AUTH_URL, origin);
assert.equal(env.CORS_ORIGIN, origin);
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN, origin);
assert.equal(env.E2EE_NATIVE_MLS_REQUIRED_PILOT, off ? "false" : "true");
const dbUrl = new URL(env.DATABASE_URL);
assert.equal(dbUrl.hostname, "127.0.0.1");
assert.equal(dbUrl.port, "38319");
assert.equal(dbUrl.pathname, "/blabber_test");
assert.equal(dbUrl.username, "blabber");
assert.ok(
  process.execArgv.some((x) => x.endsWith("/db/test/local-postgres.mjs")),
);
const tmp = await realpath(env.NATIVE_MLS_HTTPS_FIXTURE_DIR);
assert.match(tmp, /^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+$/);
const db = createPrismaClient({ DATABASE_URL: env.DATABASE_URL });
const cert = new X509Certificate(await readFile(join(tmp, "cert.pem")));
const spki = createHash("sha256")
  .update(cert.publicKey.export({ type: "spki", format: "der" }))
  .digest("base64");
const browser = await chromium.launch({
  headless: true,
  executablePath: env.NATIVE_MLS_CHROMIUM_PATH,
  args: [
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--no-sandbox",
    "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1",
    "--ignore-certificate-errors-spki-list=" + spki,
  ],
});
const suffix = randomBytes(4).toString("hex"),
  password = "Disposable-https-native-test1234";
const data = {
  texts: [
    "Native HTTPS private send " + suffix,
    "Native HTTPS private reply " + suffix,
  ],
  files: [
    {
      name: "Private HTTPS first " + suffix + ".txt",
      body: "Native HTTPS first body " + suffix,
    },
    {
      name: "Private HTTPS reply " + suffix + ".txt",
      body: "Native HTTPS reply body " + suffix,
    },
  ],
};
const canaries = [
  ...data.texts,
  ...data.files.flatMap((f) => [f.name, f.body]),
];
const requests = [],
  unexpected = [],
  uploads = [];
const config = JSON.parse(await readFile("../../vercel.json", "utf8"));
function configuredPolicy(path) {
  return config.headers
    .find(
      (r) =>
        new RegExp("^" + r.source + "$").test(path) &&
        r.headers.some((h) => h.key === "Content-Security-Policy"),
    )
    .headers.find((h) => h.key === "Content-Security-Policy").value;
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const field = (page, name) => page.getByRole("textbox", { name, exact: true });
const panel = (page) =>
  page.getByRole("region", {
    name: "Experimental encrypted group",
    exact: true,
  });
const writeName = "Write a message…",
  refreshName = "Check device and refresh";
const securePath = (id) =>
  "/secure-messages?" +
  new URLSearchParams({ conversation: id, native: "true", thread: "true" });
async function wasm(page) {
  return page.evaluate(async () => {
    try {
      await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
      return true;
    } catch {
      return false;
    }
  });
}
async function controller(page) {
  return page.evaluate(
    () => navigator.serviceWorker.controller?.scriptURL ?? null,
  );
}
async function assertDocument(response, policy, allowed, page) {
  assert.ok(response?.ok());
  assert.equal(
    response.headers()["content-security-policy"],
    configuredPolicy(policy),
  );
  assert.equal(await page.evaluate(() => isSecureContext), true);
  assert.equal(await wasm(page), allowed);
}
async function account(label, seed) {
  const context = await browser.newContext({
    locale: "en-US",
    viewport:
      label === "b"
        ? { width: 390, height: 844 }
        : { width: 1280, height: 900 },
    ...(label === "b" ? { isMobile: true, hasTouch: true } : {}),
  });
  await context.addInitScript(() => {
    localStorage.setItem("incommon:language", "en");
    localStorage.setItem("vite-ui-theme", "light");
    localStorage.setItem(
      "incommon:beta7-tour",
      JSON.stringify({ step: 0, dismissed: true, completed: true }),
    );
    window.__fixtureDocumentId = crypto.randomUUID();
  });
  await context.route("**/*", (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (url.origin !== origin) {
      unexpected.push(url.origin);
      return route.abort();
    }
    const body =
      (request.postDataBuffer() ?? Buffer.alloc(0)).toString("latin1") +
      JSON.stringify(request.headers());
    requests.push({
      path: url.pathname,
      containsCanary: canaries.some(
        (text) =>
          body.includes(text) ||
          request.url().includes(encodeURIComponent(text)),
      ),
    });
    if (url.pathname === "/api/secure-messages/mls/media-v3/upload")
      uploads.push(request.headers()["content-type"]);
    return route.continue();
  });
  const page = await context.newPage();
  const credentials = seed ?? {
    email: `https-${label}-${suffix}@example.test`,
    username: `https_${label}_${suffix}`,
    name: `HTTPS ${label}`,
  };
  await page.goto(origin + (off ? "/login" : "/register"));
  if (!off) {
    await page.getByLabel("Name", { exact: true }).fill(credentials.name);
    await page
      .getByLabel("Username", { exact: true })
      .fill(credentials.username);
  }
  await page.getByLabel("Email", { exact: true }).fill(credentials.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  if (!off) {
    await page.getByLabel("Confirm password").fill(password);
    await button(page, "Sign Up").click();
    await expect(button(page, "Skip for now")).toBeVisible({ timeout: 30000 });
    await button(page, "Skip for now").click();
  } else await button(page, "Sign In").click();
  await expect(page).toHaveURL(/\/home/, { timeout: 30000 });
  const session = await page.evaluate(async () => {
    const r = await fetch("/api/auth/get-session", {
      credentials: "include",
      cache: "no-store",
    });
    const s = await r.json();
    return s.user?.id;
  });
  assert.ok(session);
  if (seed) assert.equal(session, seed.ownerId);
  return { ...credentials, ownerId: session, page, context };
}
async function trpc(acc, method, input, query = false) {
  const result = await acc.page.evaluate(
    async ({ method, input, query }) => {
      const path = new URL("/trpc/" + method, location.origin);
      if (query && input !== undefined)
        path.searchParams.set("input", JSON.stringify(input));
      const r = await fetch(path, {
        credentials: "include",
        cache: "no-store",
        ...(!query
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(input),
            }
          : {}),
      });
      return { status: r.status, body: await r.json() };
    },
    { method, input, query },
  );
  return result;
}
async function success(acc, method, input) {
  const result = await trpc(acc, method, input);
  assert.equal(result.status, 200, method);
  return result.body.result.data;
}
async function noPlaintext(acc, id) {
  const result = await trpc(acc, "chat.sendMessage", {
    conversationId: id,
    content: "Forbidden ordinary writer",
  });
  assert.equal(result.status, 412);
}
async function nativeRefresh(acc) {
  const b = button(panel(acc.page), refreshName);
  await expect(b).toBeEnabled({ timeout: 30000 });
  await b.click();
  await expect(b).toBeEnabled({ timeout: 30000 });
  await expect(panel(acc.page).getByRole("alert")).toHaveCount(0);
}
async function enroll(acc) {
  await expect(panel(acc.page)).toBeVisible({ timeout: 30000 });
  await button(panel(acc.page), "Set up this device").click();
  await expect(field(panel(acc.page), "Your device fingerprint")).toBeVisible({
    timeout: 30000,
  });
  acc.fingerprint = await field(
    panel(acc.page),
    "Your device fingerprint",
  ).inputValue();
  assert.match(acc.fingerprint, /^[A-Za-z0-9_-]{43}$/);
  const devices = await db.nativeMlsDevice.findMany({
    where: { ownerId: acc.ownerId, revokedAt: null },
    select: { id: true },
  });
  assert.equal(devices.length, 1);
  acc.device = devices[0].id;
}
async function approve(a, b, name) {
  await field(
    panel(a.page),
    "Enter each selected device's fingerprint from an independent channel, including your own other devices.: " +
      b.device,
  ).fill(b.fingerprint);
  await button(panel(a.page), name).click();
  await expect(button(panel(a.page), refreshName)).toBeEnabled({
    timeout: 30000,
  });
}
async function ready(a, b) {
  assert.equal(
    (
      await success(a, "account.stepUp", {
        method: "password",
        secret: password,
      })
    ).confirmed,
    true,
  );
  await nativeRefresh(a);
  await panel(a.page)
    .getByRole("checkbox", { name: b.device, exact: true })
    .check();
  await approve(a, b, "Create encrypted group");
  await nativeRefresh(b);
  await approve(b, a, "Verify and approve devices");
  await expect(field(b.page, writeName)).toHaveCount(0);
  await approve(a, b, "Verify and approve devices");
  for (let i = 0; i < 8; i++) {
    for (const client of [b, a])
      if (!(await field(panel(client.page), writeName).isVisible()))
        await nativeRefresh(client);
    if (
      (await field(panel(a.page), writeName).isVisible()) &&
      (await field(panel(b.page), writeName).isVisible())
    )
      break;
  }
  for (const client of [a, b])
    await expect(field(panel(client.page), writeName)).toBeVisible({
      timeout: 30000,
    });
}
async function exchange(a, b, index) {
  const text = data.texts[index],
    file = data.files[index];
  await field(panel(a.page), writeName).fill(text);
  await button(panel(a.page), "Send").click();
  await expect(panel(a.page).getByText(text, { exact: true })).toBeVisible({
    timeout: 30000,
  });
  await nativeRefresh(b);
  await expect(panel(b.page).getByText(text, { exact: true })).toBeVisible();
  const chooser = a.page.waitForEvent("filechooser");
  await button(panel(a.page), "Attach a file").click();
  await (
    await chooser
  ).setFiles({
    name: file.name,
    mimeType: "text/plain",
    buffer: Buffer.from(file.body),
  });
  const selection=panel(a.page).getByRole("group").filter({hasText:file.name});
  await expect(selection).toBeVisible();
  await selection.getByRole("button",{name:/^Send:/}).click();
  await expect(selection).toHaveCount(0);
  await expect(panel(a.page).getByText(file.name, { exact: true })).toBeVisible(
    { timeout: 30000 },
  );
  await nativeRefresh(b);
  const row = panel(b.page).getByText(file.name, { exact: true });
  await expect(row).toBeVisible();
  const download = b.page.waitForEvent("download");
  await row
    .locator("xpath=../..")
    .getByRole("button", { name: "Download file", exact: true })
    .click();
  const result = await download;
  assert.equal(result.suggestedFilename(), file.name);
  const chunks = [];
  for await (const chunk of await result.createReadStream()) chunks.push(chunk);
  assert.equal(Buffer.concat(chunks).toString(), file.body);
  await expect(button(panel(b.page), refreshName)).toBeEnabled({
    timeout: 30000,
  });
}
try {
  if (off) {
    const saved = JSON.parse(
      await readFile(join(tmp, "https-manifest.json"), "utf8"),
    );
    const a = await account("a", saved.account);
    await assertDocument(
      await a.page.goto(origin + "/messages/" + saved.id),
      "/messages/" + saved.id,
      false,
      a.page,
    );
    await expect(
      a.page
        .locator("[data-native-required-thread=true]")
        .getByText("Encryption required", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await expect(field(a.page, writeName)).toHaveCount(0);
    await expect(
      a.page.getByRole("link", {
        name: "Open secure conversation",
        exact: true,
      }),
    ).toHaveCount(0);
    await assertDocument(
      await a.page.goto(origin + securePath(saved.id)),
      "/secure-messages",
      true,
      a.page,
    );
    await expect(
      a.page
        .getByRole("alert")
        .filter({
          hasText: "Encrypted setup is unavailable. Sending remains locked.",
        }),
    ).toBeVisible({ timeout: 30000 });
    await expect(panel(a.page)).toHaveCount(0);
    await noPlaintext(a, saved.id);
    assert.equal(
      await db.message.count({ where: { conversationId: saved.id } }),
      0,
    );
    assert.ok(
      !requests.some((r) => r.path.startsWith("/api/secure-messages/mls/")),
    );
    assert.deepEqual(unexpected, []);
    console.log(
      "HTTPS flags-OFF rebuild passed: ordinary and direct secure documents remain fail-closed, no native requests or ordinary rows.",
    );
  } else {
    const a = await account("a"),
      b = await account("b");
    // Start with an authentic previous release root worker and a separate scope.
    await a.page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      await navigator.serviceWorker.register("/fixture-other-scope/sw.js", {
        scope: "/fixture-other-scope/",
      });
      const cache = await caches.open("fixture-unrelated-cache");
      await cache.put("/fixture-marker", new Response("preserve-me"));
      await new Promise((resolve, reject) => {
        const opening = indexedDB.open("fixture-unrelated-db", 1);
        opening.onupgradeneeded = () =>
          opening.result.createObjectStore("sentinels");
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction("sentinels", "readwrite");
          tx.objectStore("sentinels").put("keep-idb", "marker");
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      });
    });
    await a.page.waitForFunction(
      () =>
        navigator.serviceWorker.controller?.scriptURL ===
        location.origin + "/sw.js",
    );
    assert.equal(await controller(b.page), null);
    await writeFile(join(tmp, "worker-version"), "candidate\n");
    assert.equal(
      await db.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`,
      1,
    );
    await success(b, "chat.updateChatPrivacy", {
      chatWhoCanMessage: "following",
    });
    const { conversationId: id } = await success(a, "chat.createDm", {
      userId: b.ownerId,
      requireNative: true,
    });
    assert.ok(id);
    assert.equal(
      (await db.conversation.findUniqueOrThrow({ where: { id } }))
        .plaintextWritesClosed,
      true,
    );
    await b.page.goto(origin + "/messages/" + id);
    const thread = b.page.locator("[data-native-required-thread=true]");
    await expect(
      thread.getByText(
        "Accepting joins the conversation only. Encryption still requires device verification.",
        { exact: true },
      ),
    ).toBeVisible({ timeout: 30000 });
    await button(thread, "Accept").click();
    await expect
      .poll(
        async () =>
          (
            await db.conversationParticipant.findUniqueOrThrow({
              where: {
                conversationId_userId: {
                  conversationId: id,
                  userId: b.ownerId,
                },
              },
            })
          ).status,
      )
      .toBe("active");
    // A enters from Home through actual SPA Messages navigation. Ordinary
    // document keeps restrictive CSP; the secure link changes the document.
    await assertDocument(
      await a.page.goto(origin + "/home"),
      "/home",
      false,
      a.page,
    );
    const before = await a.page.evaluate(() => window.__fixtureDocumentId);
    await a.page
      .getByRole("link", { name: "Messages", exact: true })
      .first()
      .click();
    await expect(a.page).toHaveURL(origin + "/messages");
    await a.page.locator(`a[href="/messages/${id}"]`).first().click();
    await expect(a.page).toHaveURL(origin + "/messages/" + id);
    assert.equal(
      await a.page.evaluate(() => window.__fixtureDocumentId),
      before,
    );
    assert.equal(await wasm(a.page), false);
    await expect(panel(a.page)).toHaveCount(0);
    await expect(field(a.page, writeName)).toHaveCount(0);
    const link = a.page.getByRole("link", {
      name: "Open secure conversation",
      exact: true,
    });
    await expect(link).toHaveAttribute("href", securePath(id));
    const response = a.page.waitForResponse(
      (r) =>
        r.request().isNavigationRequest() &&
        new URL(r.url()).pathname === "/secure-messages",
    );
    await link.click();
    await assertDocument(await response, "/secure-messages", true, a.page);
    assert.notEqual(
      await a.page.evaluate(() => window.__fixtureDocumentId),
      before,
    );
    assert.equal(await controller(a.page), origin + "/sw.js");
    await expect(panel(a.page)).toHaveCount(0);
    assert.equal(await db.nativeMlsDevice.count(), 0);
    const retire = button(a.page, "Remove offline worker and reload");
    await expect(retire).toBeVisible({ timeout: 30000 });
    const priorDoc = await a.page.evaluate(() => window.__fixtureDocumentId);
    await retire.click();
    await a.page.waitForFunction(
      (old) =>
        window.__fixtureDocumentId !== old &&
        navigator.serviceWorker.controller === null,
      priorDoc,
    );
    assert.equal(await controller(a.page), null);
    const remaining = await a.page.evaluate(async () => ({
      scopes: (await navigator.serviceWorker.getRegistrations())
        .map((r) => r.scope)
        .sort(),
      sentinel: await (
        await (
          await caches.open("fixture-unrelated-cache")
        ).match("/fixture-marker")
      ).text(),
      idb: await new Promise((resolve, reject) => {
        const opening = indexedDB.open("fixture-unrelated-db", 1);
        opening.onerror = () => reject(opening.error);
        opening.onupgradeneeded = () => {
          opening.transaction.abort();
          reject(Error("Sentinel DB was erased"));
        };
        opening.onsuccess = () => {
          const db = opening.result;
          const tx = db.transaction("sentinels", "readonly");
          const read = tx.objectStore("sentinels").get("marker");
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
          read.onsuccess = () => {
            const result = read.result;
            db.close();
            resolve(result);
          };
        };
      }),
    }));
    assert.deepEqual(remaining, {
      scopes: [origin + "/fixture-other-scope/"],
      sentinel: "preserve-me",
      idb: "keep-idb",
    });
    // B instead enters via a direct ordinary document, then via a direct secure deep link.
    await assertDocument(
      await b.page.goto(origin + "/messages/" + id),
      "/messages/" + id,
      false,
      b.page,
    );
    await expect(
      b.page.getByRole("link", {
        name: "Open secure conversation",
        exact: true,
      }),
    ).toBeVisible({ timeout: 30000 });
    await assertDocument(
      await b.page.goto(origin + securePath(id)),
      "/secure-messages",
      true,
      b.page,
    );
    assert.equal(await controller(b.page), null);
    console.log(
      "HTTPS documents: ordinary WASM denied on direct and SPA paths; native fresh document WASM allowed. Previous worker controlled secure document, retirement explicit and other scope/cache/IndexedDB preserved.",
    );
    await enroll(a);
    await enroll(b);
    assert.notEqual(a.fingerprint, b.fingerprint);
    await ready(a, b);
    await exchange(a, b, 0);
    await exchange(b, a, 1);
    await a.page.reload();
    await nativeRefresh(a);
    for (const text of data.texts)
      await expect(
        panel(a.page).getByText(text, { exact: true }),
      ).toBeVisible();
    assert.equal(await controller(a.page), null);
    assert.equal(await controller(b.page), null);
    const secureDocument = await a.page.evaluate(
      () => window.__fixtureDocumentId,
    );
    const backResponse = a.page.waitForResponse(
      (r) =>
        r.request().isNavigationRequest() &&
        new URL(r.url()).pathname === "/messages",
    );
    await a.page
      .getByRole("link", { name: "Back to the conversation list", exact: true })
      .click();
    await assertDocument(await backResponse, "/messages", false, a.page);
    assert.notEqual(
      await a.page.evaluate(() => window.__fixtureDocumentId),
      secureDocument,
    );
    await expect(panel(a.page)).toHaveCount(0);
    await noPlaintext(a, id);
    await noPlaintext(b, id);
    assert.equal(await db.message.count({ where: { conversationId: id } }), 0);
    assert.equal(
      await db.nativeMlsMediaObject.count({
        where: { conversationId: id, state: "attached" },
      }),
      2,
    );
    assert.deepEqual(uploads, [
      "application/octet-stream",
      "application/octet-stream",
    ]);
    assert.ok(!requests.some((r) => r.containsCanary));
    assert.deepEqual(unexpected, []);
    // Keep only fixture identifiers to allow a fresh authenticated flags-off phase.
    await writeFile(
      join(tmp, "https-manifest.json"),
      JSON.stringify({
        id,
        account: {
          ownerId: a.ownerId,
          username: a.username,
          email: a.email,
          name: a.name,
        },
      }),
    );
    console.log(
      "HTTPS real application acceptance passed: independent verified devices, bidirectional native text and encrypted attachment download, reload, no plaintext traffic/rows.",
    );
  }
} finally {
  await browser.close();
  await db.$disconnect();
}
