/** Disposable HTTPS loopback: actually load the maintained browser WASM under
 * our secure-document CSP. This fixture tests the file codec and opaque HTTP
 * transport, not MLS delivery or production. Mounted browser+DB tests cover
 * the latter bindings separately. Never uses real accounts, keys or hosts. */
import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash,randomBytes,X509Certificate} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createServer} from "node:https";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";

const root=fileURLToPath(new URL("../",import.meta.url)),web=join(root,"apps/web");
test("actual private-file WASM under the exact secure-document CSP uploads only opaque bytes and verifies before download",{
  skip:process.env.RUN_NATIVE_MLS_PRODUCTION_BROWSER_BOUNDARY!=="1",timeout:90000,
},async()=>{
  const tmp=await mkdtemp("/tmp/incommon-native-file-csp.");let server,browser;
  try {
    const {build}=await import(pathToFileURL(join(web,"node_modules/vite/dist/node/index.js")));
    const mod=JSON.stringify(join(web,"src/lib/e2ee/native-attachments.ts"));
    await writeFile(join(tmp,"entry.mjs"),`import {uploadNativeAttachment,downloadNativeAttachment,readAuthenticatedNativeAttachment} from ${mod};
const objectId="fixtureOpaqueObjectId_abcd1234";
const port={
  async uploadCiphertext(bytes){const r=await fetch("/fixture-object",{method:"POST",body:bytes,headers:{"Content-Type":"application/octet-stream"},redirect:"error",cache:"no-store"});if(!r.ok)throw Error("upload");return {id:objectId};},
  async downloadCiphertext(id){if(id!==objectId)throw Error("id");return fetch("/fixture-object",{redirect:"error",cache:"no-store"});}
};
window.fileFixture={
  async write(body,name,type){const file=new File([body],name,{type});const bytes=await uploadNativeAttachment(file,port);try{return Array.from(bytes);}finally{bytes.fill(0);}},
  async read(payload){const bytes=Uint8Array.from(payload);try{const {name,blob}=await downloadNativeAttachment(bytes,port);return {name,type:blob.type,body:await blob.text()};}finally{bytes.fill(0);}},
};`);
    const out=join(tmp,"dist");
    const {output}=await build({configFile:false,publicDir:false,root:web,logLevel:"error",build:{
      outDir:out,emptyOutDir:false,assetsInlineLimit:0,rollupOptions:{input:join(tmp,"entry.mjs"),output:{entryFileNames:"probe.js"}},
    }});
    const emitted=new Set(output.map(asset=>"/"+asset.fileName));
    const wasm=[...emitted].filter(asset=>asset.endsWith(".wasm"));assert.ok(wasm.length,"missing file WASM");
    const deploy=JSON.parse(await readFile(join(root,"vercel.json"),"utf8"));
    const csp=deploy.headers.find(r=>new RegExp("^"+r.source+"$").test("/secure-messages")&&r.headers.some(h=>h.key==="Content-Security-Policy"))?.headers.find(h=>h.key==="Content-Security-Policy")?.value;
    assert.ok(csp?.includes("'wasm-unsafe-eval'"));
    const crt=join(tmp,"cert.pem"),pk=join(tmp,"key.pem");
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN=localhost","-addext","subjectAltName=IP:127.0.0.1","-keyout",pk,"-out",crt],{stdio:"ignore"});
    const [cert,key]=await Promise.all([readFile(crt),readFile(pk)]);
    const spki=createHash("sha256").update(new X509Certificate(cert).publicKey.export({type:"spki",format:"der"})).digest("base64");
    let stored=Buffer.alloc(0),corrupt=false;const requests=[],served=new Set();
    server=createServer({cert,key},async(req,res)=>{
      const path=req.url,headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
      if(req.method==="GET"&&path==="/secure-messages")
        return res.writeHead(200,{...headers,"Content-Type":"text/html","Content-Security-Policy":csp}).end('<!doctype html><meta charset=utf-8><script type="module" src="/probe.js"></script>');
      if(req.method==="GET"&&emitted.has(path)){
        served.add(path);return res.writeHead(200,{...headers,"Content-Type":path.endsWith(".wasm")?"application/wasm":"text/javascript"}).end(await readFile(join(out,path)));
      }
      if(path==="/fixture-object"){
        requests.push(JSON.stringify([req.method,path,req.headers]));
        if(req.method==="POST"&&req.headers["content-type"]==="application/octet-stream"){
          const chunks=[];for await(const chunk of req)chunks.push(chunk);stored=Buffer.concat(chunks);return res.writeHead(204,headers).end();
        }
        if(req.method==="GET"){const bytes=Buffer.from(stored);if(corrupt)bytes[0]^=1;return res.writeHead(200,{...headers,"Content-Type":"application/octet-stream","Content-Length":String(bytes.length)}).end(bytes);}
      }
      return res.writeHead(404,headers).end();
    });
    await new Promise((ok,no)=>{server.once("error",no);server.listen(0,"127.0.0.1",ok);});
    const origin="https://127.0.0.1:"+server.address().port;
    const {chromium}=await import(pathToFileURL(process.env.NATIVE_MLS_PLAYWRIGHT_MODULE||join(root,"node_modules/playwright/index.mjs")));
    browser=await chromium.launch({headless:true,...(process.env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:process.env.NATIVE_MLS_CHROMIUM_PATH}:{}),args:["--ignore-certificate-errors-spki-list="+spki]});
    const body="body-"+randomBytes(24).toString("hex"),name="private-"+randomBytes(12).toString("hex")+".svg",type="image/svg+xml",external=[];
    async function fresh(){
      const ctx=await browser.newContext();await ctx.route("**/*",r=>{if(new URL(r.request().url()).origin!==origin){external.push(true);return r.abort();}return r.continue();});
      const page=await ctx.newPage();await page.goto(origin+"/secure-messages");await page.waitForFunction(()=>window.fileFixture);return {ctx,page};
    }
    const sender=await fresh();const payload=await sender.page.evaluate(([b,n,t])=>window.fileFixture.write(b,n,t),[body,name,type]);await sender.ctx.close();
    const parsed=JSON.parse(Buffer.from(payload).toString("utf8")).attachment;
    const recipient=await fresh();assert.deepEqual(await recipient.page.evaluate(p=>window.fileFixture.read(p),payload),{name,type:"application/octet-stream",body});
    corrupt=true;const denied=await recipient.page.evaluate(async p=>{try{await window.fileFixture.read(p);return false;}catch{return true;}},payload);assert.equal(denied,true);
    assert.equal(stored.length,Buffer.byteLength(body));for(const marker of [body,name,type,parsed.encryption.key.k,parsed.encryption.iv])
      assert.ok(!stored.includes(Buffer.from(marker))&&!requests.join("").includes(marker),"private file material reached transport");
    assert.equal(requests.length,3);assert.ok(wasm.every(p=>served.has(p)));assert.deepEqual(external,[]);await recipient.ctx.close();
  } finally {
    await browser?.close();if(server){server.closeAllConnections();await new Promise(ok=>server.close(ok));}await rm(tmp,{recursive:true,force:true});
  }
});
