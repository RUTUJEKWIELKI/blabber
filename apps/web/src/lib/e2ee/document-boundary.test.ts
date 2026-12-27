import {describe,expect,it} from "vitest";
import {isolateWorkspaceForDocument, secureDocumentRedirect, secureDocumentPath} from "./document-boundary";
import {nativeThreadPath,readNativeThreadSelector} from "./continuation-path";
import {nativeSecureDocumentCopy} from "../i18n/native-secure-document";
import {SUPPORTED_LANGUAGES} from "../preferences";

describe("secure document navigation",()=>{
  it("reloads only when crossing the scoped CSP boundary",()=>{
    const secure="/secure-messages?conversation=canonical&native=true&thread=true";
    expect(secureDocumentRedirect("/home","/secure-messages",secure)).toBe(secure);
    expect(secureDocumentRedirect("/secure-messages/","/messages","/messages?folder=family")).toBe("/messages?folder=family");
    expect(secureDocumentRedirect("/secure-messages","/login","/login?returnTo=%2Fsecure-messages")).toBe("/login?returnTo=%2Fsecure-messages");
    expect(secureDocumentRedirect("/login","/secure-messages",secure)).toBe(secure);
    expect(secureDocumentRedirect("/messages","/home","/home")).toBeNull();
    expect(secureDocumentRedirect("/secure-messages","/secure-messages","/secure-messages?native=true&devices=true")).toBeNull();
    expect(secureDocumentRedirect("/secure-messages/","/secure-messages","/secure-messages?native=true&devices=true")).toBe("/secure-messages?native=true&devices=true");
  });
  it("never mounts persistent workspace hosts across either side of the protected document boundary",()=>{
    for (const path of ["/secure-messages", "/SECURE-MESSAGES", "/secure%2Dmessages", "/%73ecure-messages/", "/secure-messages/other"]) {
      expect(isolateWorkspaceForDocument(path, "/messages")).toBe(true);
      expect(isolateWorkspaceForDocument("/messages", path)).toBe(true);
      expect(isolateWorkspaceForDocument(path, path)).toBe(true);
    }
    expect(isolateWorkspaceForDocument("/home", "/messages")).toBe(false);
  });
  it("does not navigate to external or inconsistent hrefs",()=>{
    expect(secureDocumentRedirect("/secure-messages","/home","//evil.example/home")).toBe("/messages");
    expect(secureDocumentRedirect("/home","/secure-messages","https://evil.example/secure-messages")).toBe("/secure-messages?native=invalid");
    expect(secureDocumentRedirect("/secure-messages","/home","/messages")).toBe("/messages");
    expect(secureDocumentPath("/secure-messages/anything")).toBe(false);
    expect(secureDocumentPath("/Secure-Messages")).toBe(false);
  });
  it.each(["/SECURE-MESSAGES", "/secure%2Dmessages", "/%73ecure-messages/", "/secure-messages/", "/secure-messages/other", "/secure-messages/%broken"])("always leaves a potential CSP alias via fresh document: %s", path=>{
    expect(secureDocumentPath(path)).toBe(false);
    expect(secureDocumentRedirect(path,"/home","/home")).toBe("/home");
    expect(secureDocumentRedirect(path,"/secure-messages","/secure-messages?native=true&devices=true")).toBe("/secure-messages?native=true&devices=true");
  });
  it("separates the settings panel, ordinary settings, and encrypted threads with real document requests",()=>{
    const k="/settings/encryption", t="/secure-messages";
    for (const [from,to] of [["/settings",k],[k,"/settings"],[k,t],[t,k]] as const) {
      expect(secureDocumentRedirect(from,to,to)).toBe(to);
      expect(isolateWorkspaceForDocument(to,from)).toBe(true);
    }
    expect(secureDocumentRedirect(k,k,k)).toBeNull();
    expect(secureDocumentPath(k)).toBe(true);
    for(const alias of [k+"/",k+"/x","/SETTINGS/encryption","/settings/%65ncryption","/settings%252Fencryption","/settings//encryption"]) {
      expect(secureDocumentPath(alias)).toBe(false);
      expect(isolateWorkspaceForDocument(alias,"/settings")).toBe(true);
      expect(secureDocumentRedirect(alias,k,k)).toBe(k);
    }
  });
  it("generates an exact, bounded native thread path",()=>{
    expect(nativeThreadPath("thread_1")).toBe("/secure-messages?conversation=thread_1&native=true&thread=true");
    expect(readNativeThreadSelector("?conversation=thread_1&native=true&thread=true")).toBe("thread_1");
    expect(readNativeThreadSelector("?conversation=thread_1&native=true")).toBeUndefined();
    expect(readNativeThreadSelector("?conversation=thread_1&native=true&thread=1")).toBeNull();
    expect(nativeThreadPath("//other.invalid")).toBe("/secure-messages?native=invalid");
  });
  it("localizes entry and boundary in every shipped language",()=>{
    expect(SUPPORTED_LANGUAGES).toHaveLength(26);
    for (const language of SUPPORTED_LANGUAGES) {
      const copy=nativeSecureDocumentCopy(language);
      expect(copy.open.length).toBeGreaterThan(1); expect(copy.boundary.length).toBeGreaterThan(10);
      if(language!=="en") expect(copy.open).not.toBe(nativeSecureDocumentCopy("en").open);
    }
  });
});
