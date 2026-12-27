/** Build-only derivation from the ordinary root worker. A production DM
 * deployment keeps ordinary offline/push behavior; it never claims an
 * uncontrolled document and never serves or stores secure-document resources
 * in the app-shell cache. Preview and flags-OFF workers remain unaffected. */
export const productionDmWorkerHeader = "/* Native MLS ordinary-DM browser boundary v1: no uncontrolled-client takeover. */";
export const productionDmAssetDeclaration = "const NATIVE_DM_PRIVATE_ASSETS = new Set(";

function replaceOnce(source:string,old:string,replacement:string):string {
  const first=source.indexOf(old);
  if(first<0||source.indexOf(old,first+old.length)!==-1)throw Error("Ordinary service worker changed; review native DM worker derivation");
  return source.slice(0,first)+replacement+source.slice(first+old.length);
}

/** Out-of-scope paths are never supplied by requests, environment variables or
 * user input. They are the known output filenames of this reviewed build. */
export function productionDmWorkerSource(ordinary:string,assets:readonly string[]):string {
  const list=[...new Set(assets)].sort();
  if(list.some(path=>!/^\/assets\/[a-zA-Z0-9_.\/-]+$/.test(path)||path.split("/").some(part=>part===".."||part===".")))
    throw Error("Invalid native DM protected build asset path");
  const protection=`${productionDmAssetDeclaration}${JSON.stringify(list)});
function nativeDmNormalizedPath(raw) {
  let path=raw;
  for(let i=0;i<3;i++){try{const decoded=decodeURIComponent(path);if(decoded===path)break;path=decoded;}catch{break;}}
  path=path.replace(/\\\\/g,"/").replace(/\\/{2,}/g,"/");
  try{return new URL(path,self.location.origin).pathname;}catch{return path;}
}
function nativeDmSecurePath(raw){return /^\\/(?:secure-messages|settings\\/encryption)(?:\\/|$)/i.test(nativeDmNormalizedPath(raw));}
function nativeDmProtectedPath(raw){
  const path=nativeDmNormalizedPath(raw);
  return nativeDmSecurePath(path)||NATIVE_DM_PRIVATE_ASSETS.has(path)||/^\\/assets\\/.*\\.wasm$/i.test(path);
}
async function evictNativeDmProtectedCacheEntries(){
  const cache=await caches.open(CACHE_NAME);
  await Promise.all((await cache.keys()).filter(request=>nativeDmProtectedPath(new URL(request.url).pathname)).map(request=>cache.delete(request)));
}
async function nativeDmNetworkIfProtected(event,request,ordinaryResponse){
  // The target path alone is insufficient: a secure document can request a
  // shared vendor JS file. An unknown subresource client also bypasses cache.
  try{
    if(event.clientId){
      const client=await self.clients.get(event.clientId);
      if(!client||nativeDmSecurePath(new URL(client.url).pathname))return fetch(request,{cache:"no-store"});
    }else if(request.mode!=="navigate")return fetch(request,{cache:"no-store"});
  }catch{return fetch(request,{cache:"no-store"});}
  return ordinaryResponse();
}
`;
  let source=productionDmWorkerHeader+"\n"+ordinary;
  source=replaceOnce(source,'self.addEventListener("install", (event) => {',protection+'\nself.addEventListener("install", (event) => {');
  source=replaceOnce(source,'      )\n      .then(() => self.clients.claim()),','      )\n      .then(evictNativeDmProtectedCacheEntries),');
  source=replaceOnce(source,'  if (url.origin !== self.location.origin || isNeverCached(url)) return;',`  if (url.origin !== self.location.origin) return;
  if (nativeDmProtectedPath(url.pathname)) { event.respondWith(fetch(request,{cache:"no-store"})); return; }
  if (isNeverCached(url)) return;`);
  source=replaceOnce(source,'      fetch(request)\n        .then((response) => {','      nativeDmNetworkIfProtected(event,request,()=>fetch(request)\n        .then((response) => {');
  source=replaceOnce(source,'          return (await cache.match("/index.html")) || cache.match("/offline.html");\n        }),','          return (await cache.match("/index.html")) || cache.match("/offline.html");\n        })),');
  source=replaceOnce(source,'  event.respondWith(staticResponse(event, request, url));','  event.respondWith(nativeDmNetworkIfProtected(event,request,()=>staticResponse(event, request, url)));');
  if(/\bclients\s*\.\s*claim\s*\(/.test(source))throw Error("Native DM worker must never take over uncontrolled clients");
  return source;
}

/** Detect implementation chunks from module IDs, not user-facing filenames.
 * Pure routing/config/preference helpers may remain in ordinary entry chunks.
 * Shared React/router/vendor assets are instead protected by secure-client
 * classification, without breaking ordinary offline navigation. */
export function isProductionDmProtectedModule(id:string):boolean {
  const moduleId=id.replace(/\\/g,"/");
  // TanStack emits a small eager route declaration with the same base output
  // name as the lazy secure page. The declaration is just shared routing
  // schema/link metadata, not an encrypted workspace implementation. Keeping
  // it cacheable preserves offline startup of unrelated ordinary routes.
  if(/\/src\/routes\/_auth\/(?:secure-messages|settings_\.encryption)\.tsx\?/.test(moduleId)&&/(?:[?&])tsr-split=component(?:&|$)/.test(moduleId))return true;
  const normalized=moduleId.split("?")[0]!;
  if(/(?:\/@wireapp\/core-crypto\/|\/age-encryption\/|\/@matrix-org\/matrix-sdk-crypto-wasm\/|\/matrix-js-sdk\/)/.test(normalized))return true;
  if(/\/src\/components\/chat\/(?:native-(?:device|group|dm|history-archive)-panel|secure-inbox-panel)\.tsx?$/.test(normalized))return true;
  const match=normalized.match(/\/src\/lib\/e2ee\/([^/]+)\.[mc]?[jt]sx?$/);
  if(!match)return false;
  return new Set([
    "native-account-recovery","native-attachments","native-cutover-ledger","native-device-management","native-dm-device",
    "native-dm-generation","native-dm-journal","native-dm-media","native-dm","native-group-generation",
    "native-group","native-history-archive-api","native-history-archive","attachments","matrix","recovery","verification",
  ]).has(match[1]!);
}

/** Rollup provides actual output names and module memberships. Do not rely
 * only on chunk-name heuristics, since shared chunks can be renamed. */
export function productionDmProtectedAssetPaths(bundle:Record<string,{type:string;fileName:string;modules?:Record<string,unknown>;referencedFiles?:string[]}>):string[] {
  const result=new Set<string>();
  for(const item of Object.values(bundle)){
    const path="/"+item.fileName;
    if(/^\/assets\/.*\.wasm$/i.test(path))result.add(path);
    if(item.type!=="chunk")continue;
    if(Object.keys(item.modules??{}).some(isProductionDmProtectedModule)){
      result.add(path);
      for(const file of item.referencedFiles??[])if(file.startsWith("assets/"))result.add("/"+file);
    }
  }
  return [...result].sort();
}
