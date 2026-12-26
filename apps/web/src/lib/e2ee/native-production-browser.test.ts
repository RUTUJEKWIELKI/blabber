import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const origin="https://www.incommon.rocks",path=origin+"/secure-messages?native=true&devices=true";
const KEY="incommon:native-browser-boundary:v1",MARKER="without-offline-worker-v1";
let storage:Map<string,string>,url:URL,worker:EventTarget & {controller:unknown; getRegistration:ReturnType<typeof vi.fn>;register:ReturnType<typeof vi.fn>};
const actualPerformance=globalThis.performance;
function document(current:string,initial=current,workerStart=0){
  url=new URL(current);vi.stubGlobal("location",url);
  vi.stubGlobal("performance",new Proxy(actualPerformance,{get(target,key){
    if(key==="getEntriesByType")return()=>[{name:initial,workerStart}];
    const value=Reflect.get(target,key,target);return typeof value==="function"?value.bind(target):value;
  }}));
}
function rootWorker(){const active={scriptURL:origin+"/sw.js"};return {scope:origin+"/",active,waiting:null,installing:null,unregister:vi.fn(async()=>true)};}
beforeEach(()=>{
  vi.resetModules();storage=new Map();
  vi.stubGlobal("localStorage",{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>storage.set(key,value)});
  vi.stubGlobal("isSecureContext",true);
  worker=Object.assign(new EventTarget(),{controller:null,getRegistration:vi.fn(async()=>undefined),register:vi.fn(async()=>({}))});
  vi.stubGlobal("navigator",{serviceWorker:worker,locks:{request:(_name:string,action:()=>Promise<unknown>)=>action()}});
  vi.stubGlobal("window",new EventTarget());document(path);
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

describe("browser-specific native preparation and PWA isolation",()=>{
  it("keeps ordinary PWA installation enabled for an untouched browser and blocks setup without explicit preparation",async()=>{
    const policy=await import("./native-production-browser");
    expect(policy.ordinaryBrowserPwaAllowed()).toBe(true);
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
    expect(policy.nativeProductionBrowserDocumentAllowed()).toBe(false);
    document(origin+"/home");await policy.registerOrdinaryNativePwa();expect(worker.register).toHaveBeenCalledOnce();
    expect(storage.has(KEY)).toBe(false);
  });
  it("records explicit opt-out before unregistering the exact root, preserves other scope data, and requires a fresh document",async()=>{
    const policy=await import("./native-production-browser"),root=rootWorker();
    worker.controller=root.active;worker.getRegistration.mockResolvedValue(root);
    root.unregister.mockImplementation(async()=>{expect(storage.get(KEY)).toBe(MARKER);return true;});
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
    expect(await policy.prepareNativeProductionBrowser()).toBe(true);
    expect(root.unregister).toHaveBeenCalledOnce();
    worker.controller=null;worker.getRegistration.mockResolvedValue(undefined);
    expect(policy.nativeProductionBrowserDocumentAllowed()).toBe(false);
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
    document(origin+"/home");await policy.registerOrdinaryNativePwa();expect(worker.register).not.toHaveBeenCalled();
    document(path);vi.resetModules();const fresh=await import("./native-production-browser");
    expect(await fresh.confirmNativeProductionBrowserDocument()).toBe(true);expect(fresh.nativeProductionBrowserDocumentAllowed()).toBe(true);
  });
  it("a fresh never-controlled browser still requires explicit durable choice and reload",async()=>{
    const policy=await import("./native-production-browser");
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
    expect(await policy.prepareNativeProductionBrowser()).toBe(true);
    expect(policy.nativeProductionBrowserDocumentAllowed()).toBe(false);
    vi.resetModules();const fresh=await import("./native-production-browser");
    expect(await fresh.confirmNativeProductionBrowserDocument()).toBe(true);
  });
  it("blocks even an unclaimed matching registration and denies other workers without unregistering them",async()=>{
    const root=rootWorker(),policy=await import("./native-production-browser");storage.set(KEY,MARKER);
    worker.getRegistration.mockResolvedValue(root);expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
    const unrelated={...root,scope:origin+"/secure-messages",unregister:vi.fn(async()=>true)};
    worker.getRegistration.mockResolvedValue(unrelated);
    expect(await policy.prepareNativeProductionBrowser()).toBe(false);expect(unrelated.unregister).not.toHaveBeenCalled();
    const unknown={...root,waiting:{scriptURL:origin+"/other-sw.js"},unregister:vi.fn(async()=>true)};
    worker.getRegistration.mockResolvedValue(unknown);
    expect(await policy.prepareNativeProductionBrowser()).toBe(false);expect(unknown.unregister).not.toHaveBeenCalled();
  });
  it("never admits an apex or a SPA-only route from Home",async()=>{
    const policy=await import("./native-production-browser");
    document(path,origin+"/home");expect(await policy.prepareNativeProductionBrowser()).toBe(false);
    document("https://incommon.rocks/secure-messages");expect(await policy.prepareNativeProductionBrowser()).toBe(false);
    expect(storage.has(KEY)).toBe(false);
  });
  it("enables production files only for an active, closed and separately admitted V3 generation in a prepared document",async()=>{
    storage.set(KEY,MARKER);
    vi.stubEnv("PROD",true);
    for(const flag of ["DM_PILOT","DM_RESTART_PILOT","GROUP_PILOT","PRODUCTION_DM_PILOT","PRODUCTION_MEDIA_PILOT"])
      vi.stubEnv("VITE_E2EE_NATIVE_MLS_"+flag,"true");
    vi.stubGlobal("__INCOMMON_NATIVE_PRODUCTION_ORIGIN__",origin);
    const config=await import("./native-dm-config"),browser=await import("./native-production-browser");
    const ready={state:"active",plaintextWritesClosed:true,nativeCutover:{},legacyUploadDrainPending:false,mediaV1Available:true as const};
    expect(config.nativeGroupMediaStatusAllowed(ready)).toBe(false);
    expect(await browser.confirmNativeProductionBrowserDocument()).toBe(true);
    expect(config.nativeGroupMediaStatusAllowed(ready)).toBe(true);
    for(const status of [undefined,{...ready,state:"pending"},{...ready,nativeCutover:null},
      {...ready,plaintextWritesClosed:false},{...ready,legacyUploadDrainPending:true},{...ready,mediaV1Available:undefined}])
      expect(config.nativeGroupMediaStatusAllowed(status)).toBe(false);
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT","false");expect(config.nativeGroupMediaStatusAllowed(ready)).toBe(false);
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT","true");
    storage.delete(KEY);expect(config.nativeGroupMediaStatusAllowed(ready)).toBe(false);
  });
  it("fails closed if a stale tab later gains control; removal never resurrects the same document",async()=>{
    storage.set(KEY,MARKER);const policy=await import("./native-production-browser");
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(true);
    worker.controller={};worker.dispatchEvent(new Event("controllerchange"));worker.controller=null;
    expect(policy.nativeProductionBrowserDocumentAllowed()).toBe(false);
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
  });
  it("refuses a navigation served by a worker before boot even if no current controller",async()=>{
    storage.set(KEY,MARKER);document(path,path,1);const policy=await import("./native-production-browser");
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
  });
  it("storage loss after admission blocks further crypto and cannot resurrect the document",async()=>{
    storage.set(KEY,MARKER);const policy=await import("./native-production-browser");
    expect(await policy.confirmNativeProductionBrowserDocument()).toBe(true);
    storage.delete(KEY);expect(policy.nativeProductionBrowserDocumentAllowed()).toBe(false);
    storage.set(KEY,MARKER);expect(await policy.confirmNativeProductionBrowserDocument()).toBe(false);
  });
  it("retains ordinary PWA behavior in OFF-capability code and respects an old explicit opt-out after rollback",async()=>{
    const policy=await import("./native-production-browser");document(origin+"/home");
    vi.stubGlobal("navigator",{serviceWorker:worker});await policy.registerOrdinaryNativePwa(false);expect(worker.register).toHaveBeenCalledOnce();
    storage.set(KEY,MARKER);await policy.registerOrdinaryNativePwa(false);expect(worker.register).toHaveBeenCalledOnce();
  });
  it("does not unregister anything when durable browser choice cannot be written",async()=>{
    const root=rootWorker();worker.controller=root.active;worker.getRegistration.mockResolvedValue(root);
    vi.stubGlobal("localStorage",{getItem:()=>null,setItem:()=>{throw Error("quota");}});
    const policy=await import("./native-production-browser");expect(await policy.prepareNativeProductionBrowser()).toBe(false);
    expect(root.unregister).not.toHaveBeenCalled();
  });
});
