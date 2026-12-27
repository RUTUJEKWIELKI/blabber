/** Build-only regression. Synthetic Vercel system values are passed to an
 * ordinary local Vite subprocess; no hosted deployment, browser credentials,
 * backend connection or production metadata. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { productionDmAssetDeclaration, productionDmWorkerSource } from "../apps/web/native-production-dm-worker.ts";

const enabled=process.env.RUN_NATIVE_MLS_PREVIEW_BUILD_TEST==="1";
const root=fileURLToPath(new URL("../",import.meta.url));
test("actual preview build embeds generated origin and writes inert worker; ordinary OFF build stays clean", {skip:!enabled,timeout:240_000},async()=>{
  assert.equal(process.env.CI,"true");
  const temp=await mkdtemp("/tmp/incommon-native-preview-build.");
  const hostname="synthetic-native-preview-build-fixture.vercel.app";
  const origin="https://"+hostname;
  const web=join(root,"apps/web");
  const previewEnv={
    PATH:process.env.PATH,HOME:temp,CI:"true",NODE_ENV:"production",VARLOCK_TELEMETRY_DISABLED:"1",
    CHECKPOINT_DISABLE:"1",DO_NOT_TRACK:"1",PH_OPT_OUT:"true",VERCEL:"1",VERCEL_ENV:"preview",VERCEL_URL:hostname,
    VITE_SERVER_URL:"",VITE_NEON_AUTH_URL:"",VITE_WEB_VITALS_ENDPOINT:"",VITE_E2EE_MATRIX_HOMESERVER:"",
    VITE_E2EE_EXPERIMENTAL:"false",VITE_E2EE_ACCOUNT_ENABLED:"false",VITE_E2EE_CONVERSATION_CUTOVER_ENABLED:"false",
    VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT:"true",VITE_E2EE_NATIVE_MLS_PREVIEW_ORIGIN:"",
    VITE_E2EE_NATIVE_MLS_DM_PILOT:"true",VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"true",
    VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"true",VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT:"false",
    VITE_E2EE_NATIVE_MLS_MEDIA_PILOT:"false",VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"false",VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT:"false",
    VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT:"false",VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT:"false",
  };
  function build(name,overrides={}) {
    const outDir=join(temp,name);
    const result=spawnSync(process.execPath,[join(web,"node_modules/vite/bin/vite.js"),"build","--outDir",outDir,"--manifest"],{
      cwd:web,env:{...previewEnv,...overrides},encoding:"utf8",timeout:90_000,maxBuffer:4*1024*1024,
    });
    if(result.error)throw result.error;
    return {outDir,status:result.status,log:result.stdout+result.stderr};
  }
  async function assetNames(out){
    return (await readdir(join(out,"assets"))).sort();
  }
  try{
    const preview=build("preview");
    assert.equal(preview.status,0,preview.log.slice(-1500));
    const sw=await readFile(join(preview.outDir,"sw.js"),"utf8");
    assert.equal(sw,"/* Native MLS isolated preview: intentionally inert service worker. */\n");
    const names=await assetNames(preview.outDir);
    assert.ok(names.some(name=>/^core_crypto_ffi.*\.wasm$/.test(name)));
    assert.ok(!names.some(name=>/^native-dm-panel[-.]/.test(name)),"Unsupported V1/V2 legacy UI must not ship to V3-only preview");
    const jsAssets=names.filter(name=>name.endsWith(".js"));
    assert.ok((await Promise.all(jsAssets.map(name=>readFile(join(preview.outDir,"assets",name),"utf8")))).some(text=>text.includes(origin)),
      "Generated deployment system origin must be compiled into the browser bundle");
    const production=build("forbidden-production",{VERCEL_ENV:"production"});
    assert.notEqual(production.status,0);
    assert.match(production.log,/Native MLS hosted candidate requires an explicit Vercel preview production build/);
    const inheritedApi=build("forbidden-api",{VITE_SERVER_URL:"https://production-api.example"});
    assert.notEqual(inheritedApi.status,0);
    assert.match(inheritedApi.log,/Native MLS preview requires an exact same-origin deployment URL/);
    const off=build("off",{VERCEL_ENV:"production",VITE_E2EE_NATIVE_MLS_DM_PILOT:"false",VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT:"false",
      VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"false",VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"false",VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"false"});
    assert.equal(off.status,0,off.log.slice(-1500));
    assert.deepEqual(await readFile(join(off.outDir,"sw.js")),await readFile(join(web,"public/sw.js")));
    assert.ok(!(await assetNames(off.outDir)).some(name=>/core_crypto_ffi/i.test(name)));
  }finally{
    await rm(temp,{recursive:true,force:true});
  }
});

/** A separate candidate for the one canonical production origin. These are
 * synthetic local build parameters, not a deployment or an activation recipe.
 * In particular, successful compilation is not proof of working hosted E2EE. */
test("actual limited production and ordinary-DM builds preserve their separate V3 text scopes", {skip:!enabled,timeout:360_000},async()=>{
  assert.equal(process.env.CI,"true");
  const temp=await mkdtemp("/tmp/incommon-native-production-build.");
  const web=join(root,"apps/web");
  const hostname="synthetic-native-production-build-fixture.vercel.app";
  const origin="https://www.incommon.rocks";
  const productionEnv={
    PATH:process.env.PATH,HOME:temp,CI:"true",NODE_ENV:"production",VARLOCK_TELEMETRY_DISABLED:"1",
    CHECKPOINT_DISABLE:"1",DO_NOT_TRACK:"1",PH_OPT_OUT:"true",VERCEL:"1",VERCEL_ENV:"production",
    VERCEL_TARGET_ENV:"production",VERCEL_URL:hostname,
    VITE_SERVER_URL:"",VITE_NEON_AUTH_URL:"",VITE_WEB_VITALS_ENDPOINT:"",VITE_E2EE_MATRIX_HOMESERVER:"",
    VITE_E2EE_EXPERIMENTAL:"false",VITE_E2EE_ACCOUNT_ENABLED:"false",VITE_E2EE_CONVERSATION_CUTOVER_ENABLED:"false",
    VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT:"false",VITE_E2EE_NATIVE_MLS_PREVIEW_ORIGIN:"",
    VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"true",VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:origin,
    VITE_E2EE_NATIVE_MLS_DM_PILOT:"true",VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"true",
    VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"false",VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT:"false",
    VITE_E2EE_NATIVE_MLS_MEDIA_PILOT:"false",VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"false",
    VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT:"false",VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT:"false",
    VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT:"false",
  };
  function build(name,overrides={}){
    const outDir=join(temp,name);
    const result=spawnSync(process.execPath,[join(web,"node_modules/vite/bin/vite.js"),"build","--outDir",outDir,"--manifest"],{
      cwd:web,env:{...productionEnv,...overrides},encoding:"utf8",timeout:90_000,maxBuffer:4*1024*1024,
    });
    if(result.error)throw result.error;
    return {outDir,status:result.status,log:result.stdout+result.stderr};
  }
  async function reject(name,overrides,error){
    const result=build(name,overrides);
    assert.notEqual(result.status,0,name+": invalid build unexpectedly succeeded");
    assert.match(result.log,error);
  }
  try{
    const candidate=build("limited-production");
    assert.equal(candidate.status,0,candidate.log.slice(-2400));
    assert.equal(await readFile(join(candidate.outDir,"sw.js"),"utf8"),
      "/* Native MLS limited production pilot: intentionally inert service worker. */\n");
    const names=(await readdir(join(candidate.outDir,"assets"))).sort();
    assert.ok(names.some(name=>/^core_crypto_ffi.*\.wasm$/.test(name)),"Native WASM must be present in V3 pilot");
    const manifest=JSON.parse(await readFile(join(candidate.outDir,".vite/manifest.json"),"utf8"));
    const chunks=Object.keys(manifest);
    assert.ok(chunks.some(name=>name.endsWith("/native-device-panel.tsx")),"Device enrollment must be compiled");
    assert.ok(chunks.some(name=>name.endsWith("/native-group-panel.tsx")),"V3 group panel must be compiled");
    assert.ok(!chunks.some(name=>/(?:native-dm-panel|native-history-archive-panel)\.tsx$/.test(name)),
      "Unsupported V1/V2 and history-backup entrypoints must not be compiled");
    assert.ok(!names.some(name=>/^(?:native-dm-panel|native-history-archive-panel|age-encryption)[.-]/.test(name)),
      "Unsupported native chunks must not ship to the text-only pilot");
    const jsAssets=names.filter(name=>name.endsWith(".js"));
    const source=await Promise.all(jsAssets.map(name=>readFile(join(candidate.outDir,"assets",name),"utf8")));
    assert.ok(source.some(code=>code.includes(origin)),"Canonical production origin must be compiled into the browser bundle");
    assert.ok(source.every(code=>!code.includes(hostname)),"Synthetic generated alias must never be embedded as a production runtime origin");

    const dmMode={VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"false",VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true"};
    const ordinary=build("ordinary-dm-production",dmMode);
    assert.equal(ordinary.status,0,ordinary.log.slice(-2400));
    const dmWorker=await readFile(join(ordinary.outDir,"sw.js"),"utf8");
    const ordinaryWorker=await readFile(join(web,"public/sw.js"),"utf8");
    const assetDeclaration=dmWorker.split("\n").find(line=>line.startsWith(productionDmAssetDeclaration));
    assert.ok(assetDeclaration?.endsWith(");"),"DM worker must embed exact protected output asset paths");
    const protectedAssets=JSON.parse(assetDeclaration.slice(productionDmAssetDeclaration.length,-2));
    assert.deepEqual(protectedAssets,[...new Set(protectedAssets)].sort());
    assert.equal(dmWorker,productionDmWorkerSource(ordinaryWorker,protectedAssets),"DM worker must be the exact reviewed no-takeover variant");
    assert.doesNotMatch(dmWorker,/\bclients\s*\.\s*claim\s*\(/);
    assert.match(dmWorker,/self.addEventListener\("push"/);assert.match(dmWorker,/self.addEventListener\("fetch"/);
    assert.match(dmWorker,/nativeDmNetworkIfProtected/);
    const ordinaryNames=(await readdir(join(ordinary.outDir,"assets"))).sort();
    assert.ok(ordinaryNames.some(name=>/^core_crypto_ffi.*\.wasm$/.test(name)));
    assert.ok(!ordinaryNames.some(name=>/^(?:native-dm-panel|native-history-archive-panel|age-encryption)[.-]/.test(name)));
    const ordinaryManifest=JSON.parse(await readFile(join(ordinary.outDir,".vite/manifest.json"),"utf8"));
    const ordinaryChunks=Object.keys(ordinaryManifest);
    assert.ok(ordinaryChunks.some(name=>name.endsWith("/native-device-panel.tsx")));
    assert.ok(ordinaryChunks.some(name=>name.endsWith("/native-group-panel.tsx")));
    assert.ok(!ordinaryChunks.some(name=>/(?:native-dm-panel|native-history-archive-panel)\.tsx$/.test(name)));
    for (const key of ordinaryChunks.filter(name=>/(?:native-device-panel|native-group-panel)\.tsx$/.test(name)))
      assert.ok(protectedAssets.includes("/"+ordinaryManifest[key].file),"Missing protected native panel from worker asset exclusion: "+key);
    for (const asset of ordinaryNames.filter(name=>/^core_crypto_ffi.*\.wasm$/.test(name)))
      assert.ok(protectedAssets.includes("/assets/"+asset),"Missing protected native WASM from worker asset exclusion: "+asset);
    const securePage=ordinaryChunks.find(key=>/\/secure-messages\.tsx\?tsr-split=component$/.test(key));
    assert.ok(securePage&&protectedAssets.includes("/"+ordinaryManifest[securePage].file),"Dedicated lazy secure page component must bypass worker cache");
    const keySettings=ordinaryChunks.find(key=>/\/settings_\.encryption\.tsx\?tsr-split=component$/.test(key));
    assert.ok(keySettings&&protectedAssets.includes("/"+ordinaryManifest[keySettings].file),"Dedicated account settings component must bypass worker cache");
    // All native crypto implementation entrypoints must remain lazy. A
    // regular Home or Messages boot must not preload a crypto engine.
    const eager=new Set();function visit(key){if(eager.has(key)||!ordinaryManifest[key])return;eager.add(key);for(const dep of ordinaryManifest[key].imports||[])visit(dep);}
    for(const key of ordinaryChunks.filter(key=>ordinaryManifest[key].isEntry))visit(key);
    assert.ok(![...eager].some(key=>/(?:native-group-panel|native-device-panel)\.tsx$/.test(key)||/core_crypto_ffi/i.test(key)));
    for (const key of eager) assert.ok(!protectedAssets.includes("/"+ordinaryManifest[key].file),
      "Protected secure implementation was pulled into the ordinary eager app shell: "+key);
    const ordinarySource=await Promise.all(ordinaryNames.filter(name=>name.endsWith(".js")).map(name=>readFile(join(ordinary.outDir,"assets",name),"utf8")));
    assert.ok(ordinarySource.some(code=>code.includes(origin)));
    assert.ok(ordinarySource.every(code=>!code.includes(hostname)));
    assert.ok(ordinarySource.some(code=>code.includes("incommon:native-browser-boundary:v1")),"Durable browser opt-out must ship with the active worker");

    // The separate private file opt-in must build the maintained file codec
    // on the canonical production app, while keeping it and both crypto WASMs
    // outside the ordinary shell cache. Never make the older media flags legal.
    const files=build("ordinary-private-files",{...dmMode,VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT:"true"});
    assert.equal(files.status,0,files.log.slice(-2400));
    const fileAssets=await readdir(join(files.outDir,"assets"));
    const fileWorker=await readFile(join(files.outDir,"sw.js"),"utf8");
    const descriptor=fileWorker.split("\n").find(line=>line.startsWith(productionDmAssetDeclaration));
    assert.ok(descriptor?.endsWith(");"));
    const protectedFiles=JSON.parse(descriptor.slice(productionDmAssetDeclaration.length,-2));
    const fileWasm=fileAssets.filter(name=>/matrix.*crypto.*\.wasm$/i.test(name));
    assert.ok(fileWasm.length>0,"Attachment WASM must be emitted by the production files build");
    for(const asset of fileWasm)assert.ok(protectedFiles.includes("/assets/"+asset),"Private file WASM must be network-only");
    await reject("groups-with-legacy-cohort",{VITE_E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT:"true"},/groups require the ordinary production audience/);
    await reject("files-with-legacy-cohort",{VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT:"true"},/media requires the ordinary production audience/);
    const targetError=/Native MLS production candidate requires explicit Vercel production build metadata/;
    const originError=/Native MLS production requires the explicitly pinned canonical origin/;
    const scopeError=/Native MLS production supports only the limited V3 text candidate/;
    await reject("preview-target",{VERCEL_ENV:"preview",VERCEL_TARGET_ENV:"preview"},targetError);
    await reject("wrong-target",{VERCEL_TARGET_ENV:"preview"},targetError);
    await reject("non-vercel",{VERCEL:""},targetError);
    await reject("wrong-origin",{VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:"https://incommon.rocks"},originError);
    await reject("provider-origin",{VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:"https://"+hostname},originError);
    await reject("wrong-api",{VITE_SERVER_URL:"https://foreign-api.example"},originError);
    await reject("required-policy",{VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"true"},scopeError);
    await reject("media",{VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"true"},scopeError);
    await reject("inherited-preview",{VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT:"true"},/Native MLS hosted audiences are mutually exclusive/);
    await reject("both-production-modes",{VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true"},/Native MLS hosted audiences are mutually exclusive/);
    await reject("ordinary-dm-wrong-origin",{...dmMode,VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:"https://incommon.rocks"},originError);
    await reject("ordinary-dm-global-cutover",{...dmMode,VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT:"true"},scopeError);
    await reject("ordinary-dm-global-birth",{...dmMode,VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"true"},scopeError);
    await reject("ordinary-dm-preview",{...dmMode,VERCEL_ENV:"preview",VERCEL_TARGET_ENV:"preview"},targetError);
  }finally{
    await rm(temp,{recursive:true,force:true});
  }
});
