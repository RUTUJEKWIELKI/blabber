/** Real Chromium *boundary* simulation: exact current Vercel CSP values and
 * the ordinary application's actual root-scope service worker on a disposable
 * HTTPS loopback origin. This is intentionally not an MLS message fixture,
 * a Vercel deployment, or a claim that hosted E2EE works. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const enabled = process.env.RUN_NATIVE_MLS_HTTPS_BOUNDARY === "1";
const root = fileURLToPath(new URL("../", import.meta.url));
const documentHtml = `<!doctype html><meta charset="utf-8"><title>Disposable HTTPS CSP and service-worker boundary probe</title>
<button id="navigate">Navigate without a document request</button>
<button id="install">Install prior ordinary service worker</button>
<output id="result">pending</output><output id="worker">pending</output>
<script src="/boundary.js" defer></script>`;
const boundaryJs = `
async function measure() {
  let wasm = "allowed";
  try { await WebAssembly.compile(Uint8Array.from([0,97,115,109,1,0,0,0])); }
  catch { wasm = "denied"; }
  document.querySelector("#result").value = [
    window.isSecureContext ? "secure" : "insecure",
    wasm,
    navigator.serviceWorker.controller ? "controlled" : "uncontrolled",
  ].join("/");
}
document.querySelector("#navigate").addEventListener("click", async () => {
  // Real same-document navigation; the browser retains the original CSP.
  history.pushState(null, "", "/messages/synthetic-thread");
  await measure();
});
document.querySelector("#install").addEventListener("click", async () => {
  try {
    await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    document.querySelector("#worker").value = "ready";
    await measure();
  } catch { document.querySelector("#worker").value = "failed"; }
});
navigator.serviceWorker.addEventListener("controllerchange", measure);
void measure();
`;

test("exact CSP and already-controlling service worker are distinct native MLS release gates", { skip: !enabled, timeout: 60_000 }, async () => {
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  const browserModule = process.env.NATIVE_MLS_PLAYWRIGHT_MODULE;
  if (browserModule) assert.ok(browserModule.startsWith("/"));
  const { chromium } = await import(browserModule ? pathToFileURL(browserModule).href : "@playwright/test");
  const tmp = await mkdtemp("/tmp/incommon-native-https-boundary.");
  let browser, server;
  try {
    // One-use key and a certificate exclusively for localhost/127.0.0.1.
    // Trust only its SPKI in this disposable Chromium process; never set
    // ignoreHTTPSErrors or global certificate bypass.
    const certPath = join(tmp, "cert.pem"), keyPath = join(tmp, "key.pem");
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
      "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1", "-keyout", keyPath, "-out", certPath,
    ], { cwd: tmp, stdio: "ignore" });
    const [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
    const x509 = new X509Certificate(cert);
    const spki = createHash("sha256").update(x509.publicKey.export({ type: "spki", format: "der" })).digest("base64");
    const configured = JSON.parse(await readFile(join(root, "vercel.json"), "utf8"));
    function actualPolicy(path) {
      const match = configured.headers.find(rule =>
        new RegExp("^" + rule.source + "$").test(path) && rule.headers.some(h=>h.key==="Content-Security-Policy"));
      const value = match?.headers.find(h=>h.key==="Content-Security-Policy")?.value;
      assert.ok(value, "Missing current production-configured CSP for " + path);
      return value;
    }
    const assets = new Map();
    for (const [file, mime] of [
      ["sw.js","text/javascript"], ["offline.html","text/html"], ["offline.css","text/css"], ["offline.js","text/javascript"],
      ["manifest.webmanifest","application/manifest+json"], ["favicon.svg","image/svg+xml"], ["icon.svg","image/svg+xml"], ["icon-maskable.svg","image/svg+xml"],
    ]) assets.set("/" + file, [mime, await readFile(join(root, "apps/web/public", file))]);
    const documents = new Set(["/","/index.html","/home","/messages/synthetic-thread","/secure-messages","/settings","/settings/encryption"]);
    let documentRequests = 0;
    server = createServer({ cert, key }, (req,res) => {
      // Only fixed routes and no cross-origin resource, proxy or network API.
      const path = req.url;
      if (req.method !== "GET") { res.writeHead(405).end(); return; }
      if (documents.has(path)) {
        documentRequests++;
        res.writeHead(200, { "Content-Type":"text/html; charset=utf-8", "Content-Security-Policy":actualPolicy(path), "Cache-Control":"no-store" }).end(documentHtml);
      } else if (path === "/boundary.js") {
        res.writeHead(200, {"Content-Type":"text/javascript","Cache-Control":"no-store"}).end(boundaryJs);
      } else if (assets.has(path)) {
        const [type,body] = assets.get(path);
        res.writeHead(200, {"Content-Type":type,"Cache-Control":"no-store"}).end(body);
      } else res.writeHead(404).end();
    });
    const port = await new Promise((resolve,reject) => {
      server.once("error",reject);
      server.listen(0,"127.0.0.1",()=>resolve(server.address().port));
    });
    const origin = "https://127.0.0.1:" + port;
    browser = await chromium.launch({
      headless:true, ...(process.env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:process.env.NATIVE_MLS_CHROMIUM_PATH}:{}),
      args: ["--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-sandbox",
        "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1",
        "--ignore-certificate-errors-spki-list="+spki],
    });
    const createContext = async () => {
      const ctx = await browser.newContext();
      await ctx.route("**/*",route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
      return ctx;
    };
    const fresh = await createContext();
    const page = await fresh.newPage();
    const ordinaryWasm = /(?:^|;\s*)script-src\s+[^;]*'wasm-unsafe-eval'/.test(actualPolicy("/home")) ? "allowed":"denied";
    const directWasm = /(?:^|;\s*)script-src\s+[^;]*'wasm-unsafe-eval'/.test(actualPolicy("/messages/synthetic-thread")) ? "allowed":"denied";
    // These are current known blockers. An intentional future hosted CSP
    // design must revise this fixture alongside an actual hosted-app test.
    assert.equal(ordinaryWasm,"denied");
    assert.equal(directWasm,"denied");
    await page.goto(origin+"/home");
    await page.waitForFunction(()=>document.querySelector("#result").value==="secure/denied/uncontrolled");
    const beforeNav=documentRequests;
    await page.locator("#navigate").click();
    await page.waitForURL(origin+"/messages/synthetic-thread");
    assert.equal(await page.locator("#result").textContent(),"secure/denied/uncontrolled");
    assert.equal(documentRequests,beforeNav,"SPA history change must not obtain a new CSP");
    await page.goto(origin+"/messages/synthetic-thread");
    await page.waitForFunction(()=>document.querySelector("#result").value==="secure/denied/uncontrolled");
    await page.goto(origin+"/secure-messages");
    await page.waitForFunction(()=>document.querySelector("#result").value==="secure/allowed/uncontrolled");
    await page.goto(origin+"/settings");
    await page.waitForFunction(()=>document.querySelector("#result").value==="secure/denied/uncontrolled");
    await page.goto(origin+"/settings/encryption");
    await page.waitForFunction(()=>document.querySelector("#result").value==="secure/allowed/uncontrolled");
    await fresh.close();

    const priorOrdinary = await createContext();
    const returning = await priorOrdinary.newPage();
    await returning.goto(origin+"/home");
    await returning.locator("#install").click();
    await returning.waitForFunction(()=>document.querySelector("#worker").value==="ready");
    await returning.waitForFunction(()=>document.querySelector("#result").value==="secure/denied/controlled");
    // Simulates a returning browser whose new app document does not register
    // any worker. The existing actual root-scoped worker still controls it.
    await returning.goto(origin+"/messages/synthetic-thread");
    await returning.waitForFunction(()=>document.querySelector("#result").value==="secure/denied/controlled");
    await returning.goto(origin+"/secure-messages");
    await returning.waitForFunction(()=>document.querySelector("#result").value==="secure/allowed/controlled");
    // WASM allowance by itself does not satisfy native-group's explicit
    // !navigator.serviceWorker.controller runtime precondition.
    await priorOrdinary.close();
  } finally {
    if (browser) await browser.close();
    if (server) await new Promise(resolve=>server.close(resolve));
    await rm(tmp,{recursive:true,force:true});
  }
});
