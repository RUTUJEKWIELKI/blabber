import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exactNativePreviewOrigin, freshNativePreviewDocument } from "./native-preview-origin";
import { INERT_NATIVE_PREVIEW_WORKER, nativeBuildGate, nativePreviewDeploymentOrigin } from "../../../native-preview-build";

const deploymentHost = "synthetic-incommon-preview-0123.vercel.app";
const deploymentOrigin = "https://" + deploymentHost;
const previewFlags = {
  VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: deploymentHost,
  VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT:"true", VITE_E2EE_NATIVE_MLS_DM_PILOT:"true",
  VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true", VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"true",
  VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT:"true",
};

describe("hosted native build gate", () => {
  it("derives exact same-origin preview from trusted generated deployment metadata without a manual URL", () => {
    expect(nativePreviewDeploymentOrigin(previewFlags)).toBe(deploymentOrigin);
    expect(nativeBuildGate(previewFlags,true)).toBe("preview");
    expect(nativeBuildGate({...previewFlags,VITE_SERVER_URL:deploymentOrigin,VITE_E2EE_NATIVE_MLS_PREVIEW_ORIGIN:deploymentOrigin},true)).toBe("preview");
    expect(nativeBuildGate({VERCEL:"1",VERCEL_ENV:"production",VERCEL_URL:deploymentHost},true)).toBe("off");
    expect(nativeBuildGate({VITE_E2EE_NATIVE_MLS_DM_PILOT:"true"},true)).toBe("local");
    expect(INERT_NATIVE_PREVIEW_WORKER.trim()).toMatch(/^\/\*[^]*\*\/$/);
    expect(INERT_NATIVE_PREVIEW_WORKER).not.toMatch(/addEventListener|fetch\(|skipWaiting|clients\.|caches\./);
  });
  it.each([
    { VERCEL: undefined },
    { VERCEL_ENV: "production" },
    { VERCEL_ENV: undefined },
    { VERCEL_TARGET_ENV: "production" },
    { VERCEL_TARGET_ENV: "custom" },
    { VERCEL_URL: "www.incommon.example" },
    { VERCEL_URL: "localhost:3001" },
    { VERCEL_URL: deploymentHost+":443" },
    { VERCEL_URL: "https://"+deploymentHost },
    { VITE_E2EE_NATIVE_MLS_DM_PILOT: "false" },
    { VITE_E2EE_NATIVE_MLS_PREVIEW_ORIGIN:"https://other-preview.vercel.app" },
    { VITE_SERVER_URL:"https://www.incommon.example" },
    { VITE_SERVER_URL:"https://other-preview.vercel.app" },
    { VITE_NEON_AUTH_URL:"https://legacy-auth.example" },
    { VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"false" },
    { VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"false" },
    { VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT:"true" },
    { VITE_E2EE_NATIVE_MLS_MEDIA_PILOT:"true" },
    { VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"true" },
    { VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT:"true" },
    { VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT:"true" },
    { VITE_E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT:"true" },
    { VITE_E2EE_EXPERIMENTAL:"true" },
    { VITE_E2EE_EXPERIMENTAL:"invalid" },
    { VITE_E2EE_ACCOUNT_ENABLED:"true" },
    { VITE_E2EE_CONVERSATION_CUTOVER_ENABLED:"true" },
    { VITE_E2EE_MATRIX_HOMESERVER:"https://matrix.example" },
    { VITE_WEB_VITALS_ENDPOINT:"https://collector.example" },
  ])("rejects unsafe hosted override %j", override => {
    expect(()=>nativeBuildGate({...previewFlags,...override},true)).toThrow();
  });
  it("cannot build preview or local pilot in a spoofed or unrecognized hosted environment", () => {
    expect(()=>nativeBuildGate(previewFlags,false)).toThrow();
    expect(()=>nativeBuildGate({...previewFlags,VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT:"false"},true)).toThrow();
    expect(()=>nativeBuildGate({VITE_E2EE_NATIVE_MLS_DM_PILOT:"true",VERCEL_ENV:"production"},true)).toThrow();
    expect(()=>nativeBuildGate({VITE_E2EE_NATIVE_MLS_PREVIEW_ORIGIN:deploymentOrigin},true)).toThrow();
  });
});

describe("canonical native preview boundary",()=>{
  it.each([
    "http://"+deploymentHost,
    deploymentOrigin+"/",
    deploymentOrigin+":443",
    deploymentOrigin+"/secure-messages",
    deploymentOrigin+"?a=b",
    deploymentOrigin+"#hash",
    "https://auth@"+deploymentHost,
    "https://"+deploymentHost+".example",
    "https://"+deploymentHost.toUpperCase(),
    "https://vercel.app",
    "https://localhost",
    "https://127.0.0.1",
    "https://www.incommon.example",
  ])("rejects noncanonical/non-deployment origin %s",value=>{
    expect(exactNativePreviewOrigin(value)).toBeNull();
  });
  it("requires the actual loaded document to be scoped, not just the current URL",()=>{
    expect(exactNativePreviewOrigin(deploymentOrigin)).toBe(deploymentOrigin);
    expect(freshNativePreviewDocument(deploymentOrigin,"/secure-messages",deploymentOrigin+"/secure-messages?conversation=synthetic")).toBe(true);
    expect(freshNativePreviewDocument(deploymentOrigin,"/secure-messages",deploymentOrigin+"/home")).toBe(false);
    expect(freshNativePreviewDocument(deploymentOrigin,"/home",deploymentOrigin+"/secure-messages")).toBe(false);
    expect(freshNativePreviewDocument(deploymentOrigin,"/secure-messages","https://other-preview.vercel.app/secure-messages")).toBe(false);
    expect(freshNativePreviewDocument(deploymentOrigin,"/secure-messages",null)).toBe(false);
  });
});

describe("preview app runtime API gate",()=>{
  const actualPerformance=globalThis.performance;
  function document(url:string, initial:string=url) {
    vi.stubGlobal("location",new URL(url));
    vi.stubGlobal("performance",new Proxy(actualPerformance,{get(target,key){
      if(key==="getEntriesByType")return ()=>[{name:initial}];
      const value=Reflect.get(target,key,target);
      return typeof value==="function"?value.bind(target):value;
    }}));
  }
  beforeEach(()=>{
    vi.resetModules();
    vi.stubEnv("PROD",true);
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_PILOT","true");
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT","true");
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT","true");
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_GROUP_PILOT","true");
    vi.stubGlobal("__INCOMMON_NATIVE_PREVIEW_ORIGIN__",deploymentOrigin);
    vi.stubGlobal("isSecureContext",true);
    vi.stubGlobal("navigator",{serviceWorker:{controller:null,addEventListener:vi.fn()}});
    document(deploymentOrigin+"/secure-messages?thread=true");
  });
  afterEach(()=>{ vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("allows exact hosted V3 and device APIs only on the fresh uncontrolled HTTPS native document",async()=>{
    const api=await import("./native-dm-config");
    expect(api.nativeDmEnabled()).toBe(true);
    expect(api.nativePreviewDocumentAllowed()).toBe(true);
    expect(api.nativeApiOrigin(deploymentOrigin,"device")).toBe(deploymentOrigin);
    expect(api.nativeApiOrigin(deploymentOrigin,"group")).toBe(deploymentOrigin);
    expect(api.nativeApiOrigin(deploymentOrigin,"legacy")).toBeNull();
    for(const remote of ["https://other-preview.vercel.app",deploymentOrigin+"/",deploymentOrigin+"/path","http://"+deploymentHost,"http://127.0.0.1:3000"]) {
      expect(api.nativeApiOrigin(remote,"group")).toBeNull();
    }
  });
  it("blocks an ordinary page or forged SPA path even though preview links may be visible",async()=>{
    const api=await import("./native-dm-config");
    document(deploymentOrigin+"/home");
    expect(api.nativeDmEnabled()).toBe(true);
    expect(api.nativeApiOrigin(deploymentOrigin,"group")).toBeNull();
    document(deploymentOrigin+"/secure-messages?thread=true",deploymentOrigin+"/home");
    expect(api.nativePreviewDocumentAllowed()).toBe(false);
    expect(api.nativeApiOrigin(deploymentOrigin,"device")).toBeNull();
  });
  it("blocks a prior worker immediately, insecure context, and non-production development",async()=>{
    const api=await import("./native-dm-config");
    vi.stubGlobal("navigator",{serviceWorker:{controller:{},addEventListener:vi.fn()}});
    expect(api.nativePreviewDocumentAllowed()).toBe(false);
    expect(api.nativeApiOrigin(deploymentOrigin,"group")).toBeNull();
    vi.stubGlobal("navigator",{serviceWorker:{controller:null,addEventListener:vi.fn()}});
    vi.stubGlobal("isSecureContext",false);
    expect(api.nativeApiOrigin(deploymentOrigin,"group")).toBeNull();
    vi.stubGlobal("isSecureContext",true);
    vi.stubEnv("PROD",false);
    expect(api.nativeDmEnabled()).toBe(false);
  });
  it("a processed controller change taints this entire document even after it becomes uncontrolled",async()=>{
    const worker={controller:null,addEventListener:vi.fn()};
    vi.stubGlobal("navigator",{serviceWorker:worker});
    const api=await import("./native-dm-config");
    expect(api.nativePreviewDocumentAllowed()).toBe(true);
    const callback=worker.addEventListener.mock.calls.find(call=>call[0]==="controllerchange")?.[1];
    expect(typeof callback).toBe("function");
    callback();
    expect(api.nativePreviewDocumentAllowed()).toBe(false);
    expect(api.nativeApiOrigin(deploymentOrigin,"device")).toBeNull();
  });
  it("rejects a service-worker access exception without opening any native API",async()=>{
    vi.stubGlobal("navigator",{get serviceWorker(){throw Error("SecurityError");}});
    const api=await import("./native-dm-config");
    expect(api.nativePreviewDocumentAllowed()).toBe(false);
    expect(api.nativeApiOrigin(deploymentOrigin,"group")).toBeNull();
  });
  it("never falls back to local or arbitrary HTTPS in a hosted preview build",async()=>{
    const api=await import("./native-dm-config");
    document("https://other-preview.vercel.app/secure-messages");
    expect(api.nativeDmEnabled()).toBe(false);
    document("http://127.0.0.1:3001/secure-messages");
    expect(api.nativeDmEnabled()).toBe(false);
  });
  it("keeps local loopback mode without requiring the hosted document, and disallows HTTPS downgrade",async()=>{
    vi.stubEnv("VITE_E2EE_NATIVE_MLS_PREVIEW_PILOT","false");
    document("https://127.0.0.1:3001/messages/synthetic");
    const api=await import("./native-dm-config");
    expect(api.nativeDmEnabled()).toBe(true);
    expect(api.nativeApiOrigin("https://localhost:3000","group")).toBe("https://localhost:3000");
    expect(api.nativeApiOrigin("http://localhost:3000","group")).toBeNull();
    expect(api.nativeApiOrigin("https://other-preview.vercel.app","group")).toBeNull();
  });
});
