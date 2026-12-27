/** Real Chromium service-worker migration fixture. It serves the actual
 * production browser worker-policy module on disposable HTTPS loopback, with
 * only the origin validator replaced by a fixture-only exact loopback pin.
 * It never opens the public production domain or exchanges real E2EE keys. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash,X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { createServer } from "node:https";
import { join } from "node:path";
import { fileURLToPath,pathToFileURL } from "node:url";
import { productionDmWorkerSource } from "../apps/web/native-production-dm-worker.ts";

const enabled=process.env.RUN_NATIVE_MLS_PRODUCTION_BROWSER_BOUNDARY==="1";
const root=fileURLToPath(new URL("../",import.meta.url));
const html=`<!doctype html><meta charset="utf-8"><title>Disposable browser preparation</title>
<a href="/secure-messages">Secure workspace</a><button id="register">Ordinary PWA</button><button id="prepare">Prepare browser and reload</button>
<output id="result">pending</output><output id="register-result">pending</output><script type="module" src="/probe.js"></script>`;
const probe=`import {registerOrdinaryNativePwa,ordinaryBrowserPwaAllowed,confirmNativeProductionBrowserDocument,nativeProductionBrowserDocumentAllowed,prepareNativeProductionBrowser} from '/policy.js';
let ready=false;function measure(){document.querySelector('#result').value=[ordinaryBrowserPwaAllowed()?'ordinary':'prepared',navigator.serviceWorker.controller?'controlled':'uncontrolled',ready&&nativeProductionBrowserDocumentAllowed()?'admitted':'blocked'].join('/');}
async function fresh(){if(['/secure-messages','/settings/encryption'].includes(location.pathname))ready=await confirmNativeProductionBrowserDocument();measure();}
navigator.serviceWorker.addEventListener('controllerchange',measure);window.addEventListener('storage',measure);
document.querySelector('#register').onclick=async()=>{await registerOrdinaryNativePwa();document.querySelector('#register-result').value=(await navigator.serviceWorker.getRegistration())?'registered':'not registered';measure();};
document.querySelector('#prepare').onclick=async()=>{if(await prepareNativeProductionBrowser())location.reload();else document.querySelector('#result').value='preparation failed';};
void fresh();`;

test("explicit per-browser transition preserves ordinary PWA; no-claim worker cannot take over a fresh secure document and legacy claims still block",{skip:!enabled,timeout:60000},async()=>{
  const tmp=await mkdtemp("/tmp/incommon-native-browser-policy.");let server,browser;
  try{
    const certName=join(tmp,"cert.pem"),keyName=join(tmp,"key.pem");
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost,IP:127.0.0.1","-keyout",keyName,"-out",certName],{stdio:"ignore"});
    const [cert,key]=await Promise.all([readFile(certName),readFile(keyName)]);
    const pin=createHash("sha256").update(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).digest("base64");
    const tsImport=process.env.NATIVE_MLS_TYPESCRIPT_MODULE||join(root,"node_modules/typescript/lib/typescript.js");
    const TS=await import(pathToFileURL(tsImport));const ts=TS.default??TS;
    function javascript(source){return ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;}
    const config=JSON.parse(await readFile(join(root,"vercel.json"),"utf8"));
    function csp(path){const policy=config.headers.find(rule=>new RegExp("^"+rule.source+"$").test(path)&&rule.headers.some(h=>h.key==="Content-Security-Policy"));return policy?.headers.find(h=>h.key==="Content-Security-Policy")?.value;}
    const publicFiles=new Map();for(const [file,mime] of [["sw.js","text/javascript"],["offline.html","text/html"],["offline.css","text/css"],["offline.js","text/javascript"],["manifest.webmanifest","application/manifest+json"],["favicon.svg","image/svg+xml"],["icon.svg","image/svg+xml"],["icon-maskable.svg","image/svg+xml"]])publicFiles.set("/"+file,[mime,await readFile(join(root,"apps/web/public",file))]);
    const legacyWorker=publicFiles.get("/sw.js")[1];
    const dmWorker=productionDmWorkerSource(legacyWorker.toString("utf8"),["/assets/native-group-fixture.js"]);
    let workerVersion="legacy",ordinaryAssetVersion=1;
    const source=await readFile(join(root,"apps/web/src/lib/e2ee/native-production-browser.ts"),"utf8");
    const policy=javascript(source);const securePaths=javascript(await readFile(join(root,"apps/web/src/lib/e2ee/secure-paths.ts"),"utf8"));const workerGuard=javascript(await readFile(join(root,"apps/web/src/lib/e2ee/native-worker-document.ts"),"utf8"));
    let origin;
    server=createServer({key,cert},(req,res)=>{
      const path=new URL(req.url,"http://fixture").pathname;
      if(req.method!=="GET"){res.writeHead(405).end();return;}
      if(["/","/index.html","/home","/secure-messages","/settings/encryption"].includes(path)){
        const headers={"Content-Type":"text/html","Cache-Control":"no-store"};const policy=csp(path);if(policy)headers["Content-Security-Policy"]=policy;
        res.writeHead(200,headers).end(html);return;
      }
      if(path==="/secure-paths"||path==="/probe.js"||path==="/policy.js"||path==="/native-worker-document"||path==="/native-preview-origin"||path==="/other/worker.js"){
        // Fixture-only exact origin replacement. The production origin pin is
        // separately unit tested and absent from this browser network entirely.
        const fixtureValidator=`const origin=${JSON.stringify(origin)};export const exactNativeProductionOrigin=value=>value===origin?origin:null;export function freshNativeProductionDocument(o,p,initial){try{const u=new URL(initial);return o===origin&&['/secure-messages','/settings/encryption'].includes(p)&&u.origin===origin&&u.pathname===p;}catch{return false;}}`;
        const body=path==="/secure-paths"?securePaths:path==="/probe.js"?probe:path==="/policy.js"?policy:path==="/native-worker-document"?workerGuard:path==="/native-preview-origin"?fixtureValidator:"/* unrelated scope */";
        res.writeHead(200,{"Content-Type":"text/javascript","Cache-Control":"no-store"}).end(body);return;
      }
      if(path==="/sw.js"){res.writeHead(200,{"Content-Type":"text/javascript","Cache-Control":"no-store"}).end(workerVersion==="legacy"?legacyWorker:dmWorker);return;}
      if(path==="/assets/ordinary-fixture.js"||path==="/assets/native-group-fixture.js"||path==="/assets/native-fixture.wasm"){
        const wasm=path.endsWith(".wasm");
        res.writeHead(200,{"Content-Type":wasm?"application/wasm":"text/javascript","Cache-Control":"public, max-age=3600"}).end(wasm?Buffer.from([0,97,115,109,1,0,0,0]):path.includes("ordinary")?`ordinary-${ordinaryAssetVersion}`:"protected");return;
      }
      const asset=publicFiles.get(path);if(asset){res.writeHead(200,{"Content-Type":asset[0],"Cache-Control":"no-store"}).end(asset[1]);return;}
      res.writeHead(404).end();
    });
    await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});origin=`https://127.0.0.1:${server.address().port}`;
    const module=process.env.NATIVE_MLS_PLAYWRIGHT_MODULE||join(root,"node_modules/playwright/index.mjs");
    const {chromium}=await import(pathToFileURL(module));
    browser=await chromium.launch({headless:true,...(process.env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:process.env.NATIVE_MLS_CHROMIUM_PATH}:{}),args:[`--ignore-certificate-errors-spki-list=${pin}`,"--disable-background-networking","--no-sandbox"]});
    const migrating=await browser.newContext(),ordinary=await browser.newContext();
    const a=await migrating.newPage(),b=await ordinary.newPage();
    for(const page of [a,b]){
      await page.goto(origin+"/home");await page.click("#register");await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
      await page.waitForFunction(()=>document.querySelector("#result").value==="ordinary/controlled/blocked");
    }
    await a.evaluate(async()=>{localStorage.setItem("fixture-key","keep");await caches.open("unrelated-fixture-cache");
      const old=await caches.open("incommon-shell-v4");await old.put("/assets/native-group-fixture.js",new Response("stale"));
      await old.put("/secure-messages",new Response("stale"));await old.put("/settings/encryption",new Response("stale"));
      await navigator.serviceWorker.register("/other/worker.js",{scope:"/other/"});});
    await a.getByText("Secure workspace").click();await a.waitForFunction(()=>document.querySelector("#result").value==="ordinary/controlled/blocked");
    await Promise.all([a.waitForNavigation(),a.click("#prepare")]);
    await a.waitForFunction(()=>document.querySelector("#result").value==="prepared/uncontrolled/admitted");
    assert.deepEqual(await a.evaluate(async()=>({key:localStorage.getItem("fixture-key"),cache:await caches.has("unrelated-fixture-cache"),unrelated:!!await navigator.serviceWorker.getRegistration("/other/")})),{key:"keep",cache:true,unrelated:true});
    assert.equal(await b.locator("#result").textContent(),"ordinary/controlled/blocked");
    const another=await migrating.newPage();await another.goto(origin+"/home");await another.click("#register");
    await another.waitForFunction(()=>document.querySelector("#register-result").value==="not registered");
    assert.equal(await another.locator("#result").textContent(),"prepared/uncontrolled/blocked");
    // Simulate pre-upgrade old JS ignoring the new preference. Registration
    // fetches the NEW no-claim worker; the already admitted document is not
    // controlled. Future navigations may be controlled and remain denied.
    workerVersion="production-dm";
    await another.evaluate(async()=>{await navigator.serviceWorker.register("/sw.js");await navigator.serviceWorker.ready;});
    assert.equal(await a.locator("#result").textContent(),"prepared/uncontrolled/admitted");
    assert.equal(await a.evaluate(()=>navigator.serviceWorker.controller),null);
    await a.waitForFunction(async()=>{const cache=await caches.open("incommon-shell-v4");return !await cache.match("/assets/native-group-fixture.js")&&!await cache.match("/secure-messages")&&!await cache.match("/settings/encryption");});
    assert.equal(await a.evaluate(()=>caches.has("unrelated-fixture-cache")),true);

    // A genuinely new ordinary user still receives app-shell offline support
    // after navigation. Verify actual Cache Storage excludes protected chunks
    // from ordinary prefetches, and a controlled secure document cannot reuse
    // a shared ordinary cache asset even though that asset is public.
    const variantOrdinary=await browser.newContext(),c=await variantOrdinary.newPage();
    await c.goto(origin+"/home");await c.click("#register");
    await c.waitForFunction(()=>document.querySelector("#register-result").value==="registered");
    await c.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    await c.reload();await c.waitForFunction(()=>navigator.serviceWorker.controller!==null);
    const ordinaryCached=await c.evaluate(async()=>{
      const a=await fetch("/assets/ordinary-fixture.js").then(r=>r.text());
      await fetch("/assets/native-group-fixture.js");await fetch("/assets/native-fixture.wasm");
      return a;
    });assert.equal(ordinaryCached,"ordinary-1");
    await c.waitForFunction(async()=>!!await (await caches.open("incommon-shell-v4")).match("/assets/ordinary-fixture.js"));
    assert.deepEqual(await c.evaluate(async()=>{const cache=await caches.open("incommon-shell-v4");return [!!await cache.match("/assets/native-group-fixture.js"),!!await cache.match("/assets/native-fixture.wasm")];}),[false,false]);
    await variantOrdinary.setOffline(true);
    const offlineOrdinary=await c.goto(origin+"/home?offline=1");
    assert.equal(offlineOrdinary?.status(),200);assert.equal(await c.getByText("Secure workspace").count(),1);
    await variantOrdinary.setOffline(false);await c.goto(origin+"/home");await c.waitForFunction(()=>navigator.serviceWorker.controller!==null);
    await c.getByText("Secure workspace").click();await c.waitForFunction(()=>document.querySelector("#result").value==="ordinary/controlled/blocked");
    ordinaryAssetVersion=2;
    assert.equal(await c.evaluate(()=>fetch("/assets/ordinary-fixture.js").then(r=>r.text())),"ordinary-2");
    assert.equal(await c.evaluate(async()=>{const cache=await caches.open("incommon-shell-v4");return (await cache.match("/assets/ordinary-fixture.js")).text();}),"ordinary-1");
    await variantOrdinary.setOffline(true);
    await assert.rejects(c.goto(origin+"/secure-messages?offline=1"),/net::ERR_/);
    await assert.rejects(c.goto(origin+"/settings/encryption"),/net::ERR_/);
    await variantOrdinary.setOffline(false);
    await variantOrdinary.close();

    // An actual adverse OLD worker that still claims uncontrolled clients
    // remains a security boundary failure. Never accept its familiar URL.
    await another.evaluate(async()=>{await (await navigator.serviceWorker.getRegistration()).unregister();});
    workerVersion="legacy";
    await another.evaluate(async()=>{await navigator.serviceWorker.register("/sw.js");await navigator.serviceWorker.ready;});
    await a.waitForFunction(()=>document.querySelector("#result").value==="prepared/controlled/blocked");
    await another.evaluate(async()=>{await (await navigator.serviceWorker.getRegistration()).unregister();});
    assert.match(await a.locator("#result").textContent(),/blocked$/);
    assert.equal(await b.locator("#result").textContent(),"ordinary/controlled/blocked");
    await migrating.close();await ordinary.close();
  }finally{
    await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(tmp,{recursive:true,force:true});
  }
});
