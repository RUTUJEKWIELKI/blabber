/**
 * Optional Chromium smoke for the disposable, operator-enabled managed Matrix pilot.
 * Requires the local fixture runner (fresh PostgreSQL, local app/API, native Synapse/Caddy).
 * Never run against a live database or hosted site. A passing run demonstrates the
 * specific supported two-person text flow, not a protocol audit or all-message E2EE.
 *
 * E2EE_LOCAL_SMOKE=1 node scripts/e2ee-local-browser-smoke.mjs
 * Optional E2EE_LOCAL_CHROMIUM_PATH selects an installed Chromium executable.
 * E2EE_LOCAL_SMOKE_EXTENDED=1 also tests a synthetic file and key recovery
 * in another clean browser context. Synthetic keys are kept only in memory.
 */
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";

const WEB = "http://localhost:3001";
const API = "http://localhost:3000";
const MATRIX = "http://127.0.0.1:18008";
const allowed = new Set([WEB, API, MATRIX]);
const fixturePath = process.env.E2EE_LOCAL_FIXTURE_FILE ?? "/tmp/incommon-e2ee-app-fixture.json";
const timeout = 45_000;
const extended = process.env.E2EE_LOCAL_SMOKE_EXTENDED === "1";
const cutover = process.env.E2EE_LOCAL_SMOKE_CUTOVER === "1";
const readyText = "The room and its devices passed the encryption checks.";
const invitationText = "Invite to a new conversation";
const verifyText = "Verify identity";
const matchText = "All seven match";
const verifiedText = "Verification completed.";
let stage = "require explicit local fixture consent";
let browser;
let proxy;
let externalBlocked = 0;
const matrixFailures = new Map();
function rememberMatrixFailure(response) {
  const url = new URL(response.url());
  if (url.origin !== MATRIX || response.status() < 400) return;
  // Log only a fixed operation class and HTTP status. No paths, MXIDs,
  // query strings, credentials, response bodies, or application messages.
  const path = url.pathname;
  const category = [
    [/\/versions$/, "versions"], [/\/sync$/, "sync"], [/\/keys\/device_signing\/upload$/, "cross-signing"],
    [/\/keys\/signatures\/upload$/, "signatures"], [/\/keys\/upload$/, "device-keys-upload"],
    [/\/keys\/query$/, "device-keys-query"], [/\/keys\/claim$/, "device-keys-claim"],
    [/\/room_keys\/version(?:\/[^/]+)?$/, "backup-version"], [/\/room_keys\/keys(?:\/|$)/, "backup-keys"],
    [/\/account_data\//, "account-data"], [/\/whoami$/, "whoami"], [/\/device[s]?\//, "devices"],
    [/\/sendToDevice\//, "to-device"], [/\/send\//, "room-send"], [/\/join(?:\/|$)/, "join"], [/\/state(?:\/|$)/, "room-state"],
    [/\/media\//, "media"], [/\/logout$/, "logout"], [/\/login$/, "login"],
  ].find(([pattern]) => pattern.test(path))?.[1] ?? "other-matrix-operation";
  const key = `${response.request().method()} ${category} ${response.status()}`;
  matrixFailures.set(key, (matrixFailures.get(key) ?? 0) + 1);
}
const abort = () => { void browser?.close().catch(() => undefined); };
process.once("SIGINT", abort);
process.once("SIGTERM", abort);

function check(condition) {
  if (!condition) throw new Error("Smoke assertion did not pass.");
}
function step(name) {
  stage = name;
  console.log(`Checking: ${name}`);
}
function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}
async function locate(locator) {
  await locator.waitFor({ state: "visible", timeout });
}
async function fixtureContext() {
  const context = await browser.newContext({
    locale: "en-US", serviceWorkers: "block", acceptDownloads: true,
  });
  // Every context is new and uses an independent cookie/IndexedDB/device store.
  // Browser requests cannot make any real hosted account changes.
  await context.route("**/*", async route => {
    let origin;
    try { origin = new URL(route.request().url()).origin; } catch { /* not allowed */ }
    if (!allowed.has(origin)) {
      externalBlocked++;
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  await context.routeWebSocket("**/*", socket => socket.close());
  await context.addInitScript(() => {
    localStorage.setItem("incommon:language", "en");
    localStorage.setItem("vite-ui-theme", "light");
    localStorage.setItem("incommon:beta7-tour", JSON.stringify({ step: 0, dismissed: true, completed: true }));
  });
  const page = await context.newPage();
  page.on("response", rememberMatrixFailure);
  page.setDefaultTimeout(timeout);
  return { context, page };
}

async function createFixtureAccount(label) {
  const username = "es" + randomBytes(7).toString("hex");
  const password = "Local-fixture!" + randomBytes(18).toString("base64url");
  const { context, page } = await fixtureContext();
  await page.goto(WEB + "/register");
  check(new URL(page.url()).origin === WEB);
  await page.getByLabel("Name", { exact: true }).fill("E2EE local fixture");
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Email", { exact: true }).fill(username + "@example.test");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await button(page, "Sign Up").click();
  await button(page, "Skip for now").click();
  await page.waitForURL(WEB + "/home", { timeout });
  const tour = button(page, "Skip the tour");
  if (await tour.isVisible()) await tour.click();
  step("open managed secure inbox in fixture account " + label);
  await page.goto(WEB + "/secure-messages");
  check(new URL(page.url()).origin === WEB);
  await locate(page.getByRole("heading", { name: "Open with Incommon", exact: true }));
  await page.locator("section.secure-inbox").getByRole("button", { name: "Sign In", exact: true }).click();
  step("create recovery key in fixture account " + label);
  await button(page, "Create recovery key").click();
  step("download recovery file in fixture account " + label);
  const [keyFile] = await Promise.all([
    page.waitForEvent("download", { timeout }),
    button(page, "Download recovery key").click(),
  ]);
  // In the extended and cutover arms only, read this synthetic key in
  // memory to exercise the other device's restore UI, never print or persist it.
  check(keyFile.suggestedFilename() === "incommon-recovery-key.txt" && (await keyFile.failure()) === null);
  let syntheticKey;
  try {
    if (extended || cutover) {
      syntheticKey = (await readFile(await keyFile.path(), "utf8")).trim();
      check(syntheticKey.length > 0);
    }
  } finally { await keyFile.delete(); }
  step("activate recovery in fixture account " + label);
  await button(page, "I saved the key").click();
  await locate(page.getByRole("heading", { name: "Private conversations", exact: true }));
  const mxid = await page.locator(".si-account > bdi").innerText();
  check(/^@ic_[0-9a-f]{32}:pilot\.invalid$/.test(mxid));
  return { context, page, username, mxid, password, syntheticKey };
}

async function ensureReady(page) {
  const thread = page.locator(".si-detail");
  const ready = thread.getByText(readyText, { exact: true });
  const retry = button(thread, "Try again");
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await ready.isVisible()) return;
    if (await retry.isVisible() && await retry.isEnabled()) await retry.click();
    // The existing status-preview cache is three seconds and the SDK sync
    // notifications can arrive after the SAS completion on the other tab.
    await new Promise(resolve => setTimeout(resolve, 3500));
  }
  check(false);
}

async function compare(a, b) {
  const panelA = a.page.getByRole("region", { name: verifyText, exact: true });
  const panelB = b.page.getByRole("region", { name: verifyText, exact: true });
  await a.page.getByRole("button", { name: verifyText + " · " + b.mxid, exact: true }).click();
  step("accept cross-device verification prompt");
  await button(panelB, "Accept").click();
  step("start actual SDK SAS verification");
  await button(panelA, verifyText).click();
  step("wait for both actual SAS comparisons");
  await Promise.all([locate(button(panelA, matchText)), locate(button(panelB, matchText))]);
  // The actual SDK-generated comparison is read from the two independent
  // rendered interfaces; do not mock it, skip it or print the symbols.
  const [sa, sb] = await Promise.all([
    panelA.locator(".si-emoji li").allTextContents(),
    panelB.locator(".si-emoji li").allTextContents(),
  ]);
  check(sa.length === 7 && sb.length === 7 && sa.every((symbol, i) => symbol.trim() && symbol === sb[i]));
  step("confirm compared symbols on both devices");
  await Promise.all([button(panelA, matchText).click(), button(panelB, matchText).click()]);
  await Promise.all([
    locate(panelA.getByText(verifiedText, { exact: true })),
    locate(panelB.getByText(verifiedText, { exact: true })),
  ]);
}

async function checkAttachment(a, b) {
  step("send synthetic file and download equivalent bytes on recipient device");
  const name = "fixture-only.txt";
  const bytes = Buffer.from("Local synthetic attachment " + randomBytes(24).toString("hex"));
  await a.page.locator(".si-detail input[type=file]").setInputFiles({ name, mimeType: "text/plain", buffer: bytes });
  const [upload] = await Promise.all([
    a.page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === MATRIX && url.pathname === "/_matrix/media/v3/upload" && response.request().method() === "POST";
    }, { timeout }),
    button(a.page.locator(".si-detail"), "Send").click(),
  ]);
  check(upload.ok() && upload.request().headers()["content-type"] === "application/octet-stream");
  const control = b.page.locator(".si-timeline li[data-own='false']").getByRole("button", { name: /Download file · fixture-only\.txt/ });
  await locate(control);
  const [download] = await Promise.all([
    b.page.waitForEvent("download", { timeout }),
    control.click(),
  ]);
  try {
    check(download.suggestedFilename() === name && (await download.failure()) === null);
    const received = await readFile(await download.path());
    check(received.equals(bytes));
    received.fill(0);
  } finally { await download.delete(); bytes.fill(0); }
}

async function restoreOnNewDevice(b, a, message) {
  step("close original recipient browser, sign into fresh device and open secure inbox");
  await b.context.close();
  const second = await fixtureContext();
  await second.page.goto(WEB + "/login");
  await second.page.getByLabel("Email", { exact: true }).fill(b.username + "@example.test");
  await second.page.getByLabel("Password", { exact: true }).fill(b.password);
  await button(second.page, "Sign In").click();
  await second.page.waitForURL(WEB + "/home", { timeout });
  await second.page.goto(WEB + "/secure-messages");
  await locate(second.page.getByRole("heading", { name: "Open with Incommon", exact: true }));
  await second.page.locator("section.secure-inbox").getByRole("button", { name: "Sign In", exact: true }).click();
  const p = second.page;
  const keyField = p.getByLabel("Paste recovery key", { exact: true });
  await locate(keyField);
  step("refuse another synthetic fixture account's recovery key");
  await keyField.fill(a.syntheticKey);
  await button(p, "Restore").click();
  await locate(p.getByText("The key does not match. Check it and try again.", { exact: true }));
  step("restore using the intended synthetic recovery key");
  await keyField.fill(b.syntheticKey);
  await button(p, "Restore").click();
  const report = p.getByRole("status").filter({ hasText: "Keys restored:" });
  await locate(report);
  const imported = (await report.textContent()).match(/Keys restored:\s*(\d+)\/(\d+)/);
  check(imported && Number(imported[1]) > 0);
  a.syntheticKey = b.syntheticKey = undefined;
  step("open restored history and require an explicit recovered-text opt-in");
  await p.locator(".si-roomlist button").filter({ hasText: a.mxid }).click();
  await locate(p.locator(".si-detail .si-status"));
  // Wait for policy/recipient verification and recovered event rendering, not
  // a fixed delay. No historical text is permitted before the explicit opt-in.
  const recoveredToggle = p.getByLabel("Show recovered text (sender authenticity not guaranteed)", { exact: true });
  await locate(recoveredToggle);
  const initialMessage = p.locator(".si-timeline").getByText(message, { exact: true });
  check(!(await initialMessage.isVisible()));
  await recoveredToggle.check();
  const recoveredMessage = p.locator(".si-timeline li[data-own='false']").filter({ hasText: message });
  await locate(recoveredMessage.getByText("Recovered text: sender not verified", { exact: true }));
  await locate(recoveredMessage.getByText(message, { exact: true }));
  check(await p.locator(".si-timeline").getByRole("button", {name: /Download file · fixture-only\.txt/}).count() === 0);
  await recoveredToggle.uncheck();
  await initialMessage.waitFor({ state: "hidden", timeout });
  await second.context.close();
}

try {
  if (process.env.E2EE_LOCAL_SMOKE !== "1" || process.env.PWDEBUG || process.env.DEBUG) {
    throw new Error("Use E2EE_LOCAL_SMOKE=1; do not enable Playwright or browser debug logging.");
  }
  const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
  check(fixture.disposable === true && fixture.webOrigin === WEB && fixture.apiOrigin === API &&
    fixture.matrixOrigin === MATRIX && Number.isSafeInteger(fixture.pid) && fixture.pid > 1);
  process.kill(fixture.pid, 0); // refuses a stale runner marker

  step("start fresh Chromium with external networking blocked");
  // Loopback bypass is exact for the two documented fixture hostnames. A local
  // rejecting proxy (plus context routing) keeps background networking and
  // external redirects away from actual remote hosts.
  proxy = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", resolve);
  });
  const { chromium } = await import("@playwright/test");
  browser = await chromium.launch({
    ...(process.env.E2EE_LOCAL_CHROMIUM_PATH ? { executablePath: process.env.E2EE_LOCAL_CHROMIUM_PATH } : {}),
    headless: true,
    args: [
      `--proxy-server=http://127.0.0.1:${proxy.address().port}`,
      "--proxy-bypass-list=localhost;127.0.0.1",
      "--disable-background-networking", "--disable-sync",
    ],
  });
  step("register and create recovery key in independent fixture account A");
  const a = await createFixtureAccount("A");
  step("register and create recovery key in independent fixture account B");
  const b = await createFixtureAccount("B");
  check(a.mxid !== b.mxid);
  if (cutover) {
    const { runCutover } = await import("./e2ee-local-cutover-flow.mjs");
    await runCutover({ a, b, WEB, MATRIX, timeout, check, step, button, locate, compare, ensureReady });
  } else {
  step("invite account B to new sealed conversation");
  await a.page.getByLabel("Incommon handles (one to seven, separated by commas)").fill(b.username);
  await button(a.page, invitationText).click();
  await locate(a.page.locator(".si-room-heading").getByText(b.mxid, { exact: true }));
  await b.page.locator(".si-roomlist button").filter({ hasText: a.mxid }).click();
  await b.page.locator(".si-detail").getByRole("button", { name: "Accept", exact: true }).click();
  await locate(b.page.getByRole("button", { name: verifyText + " · " + a.mxid, exact: true }));

  step("compare all seven SDK symbols in order on both independent devices");
  await compare(a, b);
  step("confirm both supported room/device policies pass");
  await Promise.all([ensureReady(a.page), ensureReady(b.page)]);

  let backupObserved = false;
  if (extended) b.page.on("response", response => {
    const url = new URL(response.url());
    if (url.origin === MATRIX && /\/room_keys\/keys(?:\/|$)/.test(url.pathname) &&
        response.request().method() === "PUT" && response.ok()) backupObserved = true;
  });
  step("send synthetic text through encrypted event type and read on the other account");
  const message = "Synthetic secure text " + randomBytes(16).toString("hex");
  const write = a.page.locator(".si-detail").getByLabel("Write a message…", { exact: true });
  await write.fill(message);
  const [wire] = await Promise.all([
    a.page.waitForResponse(response => {
      const req = response.request(), url = new URL(req.url());
      return url.origin === MATRIX && req.method() === "PUT" &&
        /^\/_matrix\/client\/(?:v3|r0)\/rooms\/[^/]+\/send\/m\.room\.encrypted\/[^/]+$/.test(url.pathname);
    }, { timeout }),
    button(a.page.locator(".si-detail"), "Send").click(),
  ]);
  const envelope = wire.request().postDataJSON();
  // Check only ordinary SDK wire format and canary absence as booleans. This
  // is functional interoperability evidence, not proof against server compromise.
  check(wire.ok() && envelope.algorithm === "m.megolm.v1.aes-sha2" &&
    typeof envelope.session_id === "string" && envelope.session_id.length > 0 &&
    typeof envelope.ciphertext === "string" && envelope.ciphertext.length > 0 &&
    !wire.request().postData().includes(message));
  await locate(b.page.locator(".si-timeline li[data-own='false']").getByText(message, { exact: true }));

  if (extended) {
    await checkAttachment(a, b);
    step("wait for recipient's successful Matrix encrypted-backup write");
    const deadline = Date.now() + 90_000;
    while (!backupObserved && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 1000));
    check(backupObserved);
    await restoreOnNewDevice(b, a, message);
    console.log("PASS: synthetic file round-trip and explicit restored-text flow on a new device.");
  }
  step("confirm fixture runner is still alive and close isolated browser contexts");
  process.kill(fixture.pid, 0);
  await a.context.close();
  if (!extended) await b.context.close();
  console.log("PASS: real managed pilot registration, recovery download, sealed invitation, SAS, encrypted SDK send, recipient read.");
  }
  console.log(`External requests blocked: ${externalBlocked}. No keys, message text, screenshots, traces, or session data retained by the harness.`);
} catch {
  // Avoid Playwright's error/locator dump: it can contain fixture secrets,
  // comparison symbols, request bodies, or test messages.
  console.error(`FAIL: ${stage}. Check the documented disposable fixture and retry (no secret-bearing diagnostics retained).`);
  if (matrixFailures.size) console.error("Sanitized Matrix failure categories:", JSON.stringify(Object.fromEntries(matrixFailures)));
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  if (proxy) await new Promise(resolve => proxy.close(resolve));
}
