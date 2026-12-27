import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exactNativeProductionOrigin, freshNativeProductionDocument } from "./native-preview-origin";
import { INERT_NATIVE_PRODUCTION_WORKER, nativeBuildGate } from "../../../native-preview-build";

const origin = "https://www.incommon.rocks";
const flags = {
  VERCEL:"1", VERCEL_ENV:"production", VERCEL_TARGET_ENV:"production",
  VERCEL_URL:"synthetic-incommon-production.vercel.app",
  VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"true", VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:origin,
  VITE_E2EE_NATIVE_MLS_DM_PILOT:"true", VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",
  VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"true",
};

describe("limited production native build admission",()=>{
  it("requires reviewed explicit production build metadata and is off by default",()=>{
    expect(nativeBuildGate(flags,true)).toBe("production");
    expect(nativeBuildGate({...flags,VITE_SERVER_URL:origin},true)).toBe("production");
    expect(nativeBuildGate({VERCEL:"1",VERCEL_ENV:"production",VERCEL_URL:flags.VERCEL_URL},true)).toBe("off");
    expect(INERT_NATIVE_PRODUCTION_WORKER.trim()).toMatch(/^\/\*[^]*\*\/$/);
    expect(INERT_NATIVE_PRODUCTION_WORKER).not.toMatch(/addEventListener|fetch\(|skipWaiting|clients\.|caches\./);
    expect(()=>nativeBuildGate(flags,false)).toThrow();
  });
  it.each([
    {VERCEL:undefined}, {VERCEL_ENV:"preview"}, {VERCEL_TARGET_ENV:"preview"}, {VERCEL_TARGET_ENV:"custom"},
    {VERCEL_URL:undefined}, {VERCEL_URL:"production.example"}, {VERCEL_URL:"localhost:3001"},
    {VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:undefined}, {VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:"https://incommon.rocks"},
    {VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"false"}, {VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT:"true"},
    {VITE_E2EE_NATIVE_MLS_PREVIEW_ORIGIN:"https://synthetic-incommon-production.vercel.app"},
    {VITE_SERVER_URL:"https://incommon.rocks"}, {VITE_SERVER_URL:"https://attacker.example"}, {VITE_NEON_AUTH_URL:"https://auth.example"},
    {VITE_E2EE_NATIVE_MLS_DM_PILOT:"false"}, {VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"false"}, {VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"false"},
    {VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"true"}, {VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT:"true"},
    {VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT:"true"}, {VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT:"true"},
    {VITE_E2EE_NATIVE_MLS_MEDIA_PILOT:"true"}, {VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"true"},
    {VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT:"true"}, {VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"invalid"},
    {VITE_E2EE_EXPERIMENTAL:"true"}, {VITE_E2EE_ACCOUNT_ENABLED:"true"}, {VITE_E2EE_CONVERSATION_CUTOVER_ENABLED:"true"},
    {VITE_E2EE_MATRIX_HOMESERVER:"https://matrix.example"}, {VITE_WEB_VITALS_ENDPOINT:"https://collector.example"},
  ])("rejects unsafe production build override %j",override=>{
    expect(()=>nativeBuildGate({...flags,...override},true)).toThrow();
  });
  it("admits a distinct ordinary-DM production audience, never the isolated pilot at the same time",()=>{
    const ordinary={...flags,VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"false",VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true"};
    expect(nativeBuildGate(ordinary,true)).toBe("production-dm");
    expect(()=>nativeBuildGate({...ordinary,VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"true"},true)).toThrow();
    expect(()=>nativeBuildGate({...ordinary,VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT:"true"},true)).toThrow();
    expect(()=>nativeBuildGate({...ordinary,VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"true"},true)).toThrow();
    expect(()=>nativeBuildGate({...ordinary,VERCEL_ENV:"preview"},true)).toThrow();
  });
  it("admits V3 files only as an explicit ordinary production capability",()=>{
    const key="VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT";
    const ordinary={...flags,VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"false",VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true"};
    expect(nativeBuildGate({...ordinary,[key]:"true"},true)).toBe("production-dm");
    for(const other of [flags,{}, {...ordinary,VERCEL_ENV:"preview"},{...ordinary,VITE_SERVER_URL:"https://other.invalid"},
      {...ordinary,VITE_E2EE_NATIVE_MLS_MEDIA_PILOT:"true"},{...ordinary,VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"true"}])
      expect(()=>nativeBuildGate({...other,[key]:"true"},true)).toThrow();
    expect(()=>nativeBuildGate({...ordinary,[key]:"yes"},true)).toThrow();
  });
  it("admits ordinary production groups independently of media and rejects mixed audiences",()=>{
    const key="VITE_E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT";
    const ordinary={...flags,VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT:"false",VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true"};
    for(const media of [undefined,"false","true"])expect(nativeBuildGate({...ordinary,[key]:"true",VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT:media},true)).toBe("production-dm");
    for(const other of [flags,{}, {...ordinary,VERCEL_ENV:"preview"},{...ordinary,VERCEL_TARGET_ENV:"custom"},
      {...ordinary,VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:"https://incommon.rocks"}, {...ordinary,VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"true"}])
      expect(()=>nativeBuildGate({...other,[key]:"true"},true)).toThrow();
    expect(()=>nativeBuildGate({...ordinary,[key]:"1"},true)).toThrow();
  });
  it("rejects production origin configured in an otherwise OFF build",()=>{
    expect(()=>nativeBuildGate({VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:origin},true)).toThrow();
  });
});

describe("exact production origin and document",()=>{
  it.each([
    "https://incommon.rocks", "http://www.incommon.rocks", "https://www.incommon.rocks:443",
    origin+"/", origin+"?a=b", origin+"#hash", origin+"/secure-messages", origin+".example",
    "https://auth@www.incommon.rocks", "https://WWW.INCOMMON.ROCKS", "https://synthetic-native.vercel.app", null,
  ])("rejects noncanonical production origin %s",value=>{
    expect(exactNativeProductionOrigin(value)).toBeNull();
  });
  it("allows only a fresh exact account settings document, never a rewritten thread or query alias", () => {
    const path = "/settings/encryption";
    expect(freshNativeProductionDocument(origin,path,origin+path)).toBe(true);
    expect(freshNativeProductionDocument(origin,path,origin+path+"#native-history-archive")).toBe(true);
    for (const notCanonical of ["/settings", "/settings/encryption/", "/settings/encryption?unexpected=1",
      "/settings/encryption/child", "/settings/%65ncryption", "/secure-messages"]) {
      expect(freshNativeProductionDocument(origin,path,origin+notCanonical)).toBe(false);
      expect(freshNativeProductionDocument(origin,notCanonical,origin+path)).toBe(false);
    }
  });
  it("rejects SPA rewrites, alias paths, and initial documents on another host",()=>{
    expect(exactNativeProductionOrigin(origin)).toBe(origin);
    const path = "/secure-messages";
    expect(freshNativeProductionDocument(origin,path,origin+path+"?native=true&devices=true")).toBe(true);
    expect(freshNativeProductionDocument(origin,path,origin+"/home")).toBe(false);
    expect(freshNativeProductionDocument(origin,"/home",origin+path)).toBe(false);
    for (const alias of ["/secure-messages/", "/secure-messages/child", "/SECURE-MESSAGES", "/%73ecure-messages"]) {
      expect(freshNativeProductionDocument(origin,alias,origin+alias)).toBe(false);
      expect(freshNativeProductionDocument(origin,path,origin+alias)).toBe(false);
    }
    expect(freshNativeProductionDocument(origin,path,"https://incommon.rocks"+path)).toBe(false);
    expect(freshNativeProductionDocument(origin,path,"https://synthetic-native.vercel.app"+path)).toBe(false);
  });
});

describe("limited production runtime",()=>{
  const actualPerformance=globalThis.performance;
  function document(url:string, initial:string=url, workerStart=0) {
    vi.stubGlobal("location",new URL(url));
    vi.stubGlobal("performance",new Proxy(actualPerformance,{get(target,key){
      if(key==="getEntriesByType")return ()=>[{name:initial,workerStart}];
      const value=Reflect.get(target,key,target);
      return typeof value==="function"?value.bind(target):value;
    }}));
  }
  beforeEach(()=>{
    vi.resetModules();
    vi.stubEnv("PROD",true);
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_PRODUCTION_PILOT","true");
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT","false");
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_PILOT","true");
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT","true");
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_GROUP_PILOT","true");
    vi.stubGlobal("__INCOMMON_NATIVE_PRODUCTION_ORIGIN__",origin);
    vi.stubGlobal("isSecureContext",true);
    vi.stubGlobal("navigator",{serviceWorker:{controller:null,addEventListener:vi.fn()}});
    document(origin+"/secure-messages?native=true&devices=true");
  });
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  it("allows only device and V3 APIs on the exact uncontrolled document and not other modes",async()=>{
    for (const name of ["MEDIA_PILOT","GROUP_MEDIA_PILOT","HISTORY_ARCHIVE_PILOT","REQUIRED_PILOT","EXISTING_POLICY_PILOT","V3_CAPACITY_16_PILOT","CUTOVER_PILOT"]) {
      // Impossible in an admitted build, but the runtime cannot widen even
      // if an inherited compile-time flag is accidentally set.
      vi.stubEnv("VITE_E2EE_NATIVE_MLS_"+name,"true");
    }
    const config=await import("./native-dm-config");
    expect(config.nativeDmEnabled()).toBe(true);
    expect(config.nativeGroupEnabled()).toBe(true);
    expect(config.nativeHostedDocumentAllowed()).toBe(true);
    expect(config.nativePreviewDocumentAllowed()).toBe(false);
    expect(config.nativeApiOrigin(origin,"device")).toBe(origin);
    expect(config.nativeApiOrigin(origin,"group")).toBe(origin);
    expect(config.nativeApiOrigin(origin,"legacy")).toBeNull();
    expect(config.nativeGroupRequiredEnabled()).toBe(false);
    expect(config.nativeGroupCutoverEnabled()).toBe(false);
    expect(config.nativeGroupWide16Enabled()).toBe(false);
    expect(config.nativeDmMediaEnabled()).toBe(false);
    expect(config.nativeGroupMediaEnabled()).toBe(false);
    expect(config.nativeHistoryArchiveEnabled()).toBe(false);
    for (const remote of ["https://incommon.rocks",origin+"/",origin+"/api",origin+":443","http://www.incommon.rocks"]) {
      expect(config.nativeApiOrigin(remote,"group")).toBeNull();
    }
  });
  it("rejects incorrect or absent pin, conflicting audiences, non-production and insecure contexts",async()=>{
    const config=await import("./native-dm-config");
    vi.stubGlobal("__INCOMMON_NATIVE_PRODUCTION_ORIGIN__","https://incommon.rocks");
    expect(config.nativeDmEnabled()).toBe(false);
    vi.stubGlobal("__INCOMMON_NATIVE_PRODUCTION_ORIGIN__",undefined);
    expect(config.nativeDmEnabled()).toBe(false);
    vi.stubGlobal("__INCOMMON_NATIVE_PRODUCTION_ORIGIN__",origin);
    vi.stubEnv("PROD",false);
    expect(config.nativeDmEnabled()).toBe(false);
    vi.stubEnv("PROD",true);
    vi.stubGlobal("isSecureContext",false);
    expect(config.nativeDmEnabled()).toBe(false);
    vi.stubGlobal("isSecureContext",true);
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT","true");vi.resetModules();
    expect((await import("./native-dm-config")).nativeDmEnabled()).toBe(false);
  });
  it("rejects apex, generated alias, loopback and ordinary-document SPA transition",async()=>{
    const config=await import("./native-dm-config");
    for(const remote of ["https://incommon.rocks","https://synthetic-native.vercel.app","https://127.0.0.1:3001","https://other.example"]){
      document(remote+"/secure-messages");expect(config.nativeDmEnabled()).toBe(false);
      expect(config.nativeApiOrigin(remote,"group")).toBeNull();
    }
    document(origin+"/home");expect(config.nativeApiOrigin(origin,"group")).toBeNull();
    document(origin+"/secure-messages",origin+"/home");expect(config.nativeApiOrigin(origin,"device")).toBeNull();
  });
  it("taints a document permanently on controllerchange even after the controller disappears",async()=>{
    const worker={controller:null,addEventListener:vi.fn()};
    vi.stubGlobal("navigator",{serviceWorker:worker});
    const config=await import("./native-dm-config");
    expect(config.nativeApiOrigin(origin,"device")).toBe(origin);
    const changed=worker.addEventListener.mock.calls.find(call=>call[0]==="controllerchange")?.[1];
    expect(typeof changed).toBe("function");changed();
    expect(config.nativeHostedDocumentAllowed()).toBe(false);
    expect(config.nativeApiOrigin(origin,"group")).toBeNull();
  });
  it("denies navigation originally served by a worker, even where current controller is already null",async()=>{
    document(origin+"/secure-messages",origin+"/secure-messages",1);
    const config=await import("./native-dm-config");
    expect(config.nativeApiOrigin(origin,"group")).toBeNull();
    document(origin+"/secure-messages");expect(config.nativeApiOrigin(origin,"group")).toBeNull();
  });
});
