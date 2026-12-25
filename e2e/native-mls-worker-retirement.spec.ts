import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "@playwright/test";

// Actual Chromium service-worker lifecycle, Cache Storage and nonextractable
// browser key storage on a disposable loopback HTTP origin only. The stubbed
// native build flag permits testing the helper independent of deployment flags.
test("explicit app-worker retirement retains other scopes and local key storage", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The service-worker lifecycle fixture is verified with Chromium");
  const helper = stripTypeScriptTypes(readFileSync(new URL("../apps/web/src/lib/e2ee/native-worker-retirement.ts", import.meta.url), "utf8"));
  const documentGuard = stripTypeScriptTypes(readFileSync(new URL("../apps/web/src/lib/e2ee/native-worker-document.ts", import.meta.url), "utf8"));
  const worker = 'self.addEventListener("install", e=>e.waitUntil(self.skipWaiting()));self.addEventListener("activate", e=>e.waitUntil(self.clients.claim()));';
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    response.setHeader("Cache-Control", "no-store");
    if (path === "/sw.js" || path === "/other-worker.js") {
      response.setHeader("Content-Type","application/javascript");
      response.end(worker);
    } else if (path === "/native-worker-retirement.mjs") {
      response.setHeader("Content-Type","application/javascript");
      response.end(helper);
    } else if (path === "/native-worker-document.mjs") {
      response.setHeader("Content-Type","application/javascript");
      response.end(documentGuard);
    } else if (path === "/native-dm-config") {
      response.setHeader("Content-Type","application/javascript");
      response.end("export const nativeDmEnabled = () => true;");
    } else {
      response.setHeader("Content-Type","text/html");
      response.end('<!doctype html><title>Local retirement test</title><button id="retire">Remove</button>');
    }
  });
  await new Promise<void>((ok, bad) => {
    server.once("error", bad);
    server.listen(0, "127.0.0.1", ok);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("missing fixture address");
    const origin = "http://127.0.0.1:" + address.port;
    const url = origin + "/secure-messages";
    await page.goto(url);
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
    });
    await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith("/sw.js"));
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("/other-worker.js", {scope:"/other-app/"});
      const cache = await caches.open("isolated-fixture");
      await cache.put("/sentinel", new Response("retained"));
      const key = await crypto.subtle.generateKey({name:"AES-GCM",length:256}, false, ["encrypt","decrypt"]);
      await new Promise<void>((ok,bad) => {
        const request = indexedDB.open("keys-fixture",1);
        request.onupgradeneeded = () => request.result.createObjectStore("keys");
        request.onerror = () => bad(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("keys","readwrite");
          tx.objectStore("keys").put(key,"key");
          tx.oncomplete = () => { db.close(); ok(); };
          tx.onabort = () => bad(tx.error);
        };
      });
      const path = "/native-worker-retirement.mjs";
      const helper = await import(path);
      const guardPath = "/native-worker-document.mjs";
      const guard = await import(guardPath);
      if (guard.nativeWorkerDocumentUncontrolled()) throw Error("controlled document admitted");
      if (!await helper.canRetireNativeWorker()) throw Error("root worker ineligible");
      if ((await navigator.serviceWorker.getRegistrations()).length !== 2) throw Error("inspection changed registrations");
      document.querySelector<HTMLButtonElement>("#retire")!.onclick = async () => {
        if (!await helper.retireNativeWorker()) throw Error("retirement failed");
        if (guard.nativeWorkerDocumentUncontrolled()) throw Error("same document reopened after retirement");
        // Even after unregister the current document can still be controlled.
        // Never allow cryptography on that basis; actually reload it.
        window.location.reload();
      };
    });
    const reloaded = page.waitForNavigation({url});
    await page.getByRole("button",{name:"Remove",exact:true}).click();
    await reloaded;
    await page.waitForFunction(() => navigator.serviceWorker.controller === null);
    expect(await page.evaluate(async () => {
      const guardPath = "/native-worker-document.mjs";
      const guard = await import(guardPath);
      const fresh = guard.nativeWorkerDocumentUncontrolled();
      const remaining = await navigator.serviceWorker.getRegistrations();
      const sentinel = await (await caches.match("/sentinel"))?.text();
      const key = await new Promise<CryptoKey>((ok,bad)=>{
        const request = indexedDB.open("keys-fixture",1);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("keys","readonly");
          const read = tx.objectStore("keys").get("key");
          tx.oncomplete = () => { db.close(); ok(read.result); };
          tx.onabort = () => bad(tx.error);
        };
        request.onerror = () => bad(request.error);
      });
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const bytes = await crypto.subtle.encrypt({name:"AES-GCM",iv},key,new Uint8Array([5]));
      const clear = new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv},key,bytes));
      return {
        allKnownScopes:remaining.map(registration=>new URL(registration.scope).pathname),
        sentinel,keyNonextractable:key.extractable===false,keyUsable:clear[0]===5,fresh,
      };
    })).toEqual({allKnownScopes:["/other-app/"],sentinel:"retained",keyNonextractable:true,keyUsable:true,fresh:true});
    await page.goto(origin+"/other-app/page");
    await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith("/other-worker.js"));
    expect(await page.evaluate(async () => {
      const path = "/native-worker-retirement.mjs";
      const helper = await import(path);
      return [await helper.canRetireNativeWorker(),await helper.retireNativeWorker(),(await navigator.serviceWorker.getRegistrations()).length];
    })).toEqual([false,false,1]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(ok => server.close(() => ok()));
  }
});
