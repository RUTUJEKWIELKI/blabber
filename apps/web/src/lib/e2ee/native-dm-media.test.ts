import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { webcrypto, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeDmMediaPort, NATIVE_DM_MEDIA_MAX_BYTES } from "./native-dm-media";
import { uploadNativeAttachment, downloadNativeAttachment, readAuthenticatedNativeAttachment, NATIVE_ATTACHMENT_CONTENT_TYPE } from "./native-attachments";
const origin="http://127.0.0.1:38349",id=Buffer.alloc(32,42).toString("base64url"),name="secret-artifact.svg",mime="image/svg+xml",body="Synthetic secret media body";
const scope={conversationId:"test-thread",generation:2,groupId:"icmls_"+"a".repeat(32),rosterHash:Buffer.alloc(32,8).toString("base64url"),epoch:1 as const};
function fixture(){
  vi.stubGlobal("crypto",webcrypto);vi.stubGlobal("Blob",NodeBlob);
  let stored:Uint8Array<ArrayBuffer>=new Uint8Array();const observed:string[]=[];
  const device={identity:{origin,expectedOwnerId:"owner",deviceId:"0000000000000001",accountUuid:"00000000-0000-4000-8000-000000000001",bindingPublicKey:"key",mlsPublicKey:"mls"},signOperation:vi.fn(async(_offer:unknown,_action:string,_conversation:string,_digest:string,_protocol?:1|2|3)=>Buffer.alloc(64,7).toString("base64url"))};
  const send=vi.fn(async(url:string,init:RequestInit)=>{
    const path=new URL(url).pathname.split("/").at(-1);const headers=new Headers(init.headers);
    expect(new URL(url).origin).toBe(origin);expect(init.redirect).toBe("error");expect(init.referrerPolicy).toBe("no-referrer");expect(init.cache).toBe("no-store");expect(init.credentials).toBe("include");
    const raw=typeof init.body==="string"?init.body:Buffer.from(init.body as Uint8Array).toString("latin1");
    observed.push(raw+JSON.stringify([...headers.entries()])+url);
    if(path==="challenge") {const selectors=JSON.parse(raw);return Response.json({...selectors,challengeId:Buffer.alloc(32,4).toString("base64url"),expiresAt:new Date(Date.now()+60_000).toISOString()});}
    if(path==="reserve")return Response.json({id});
    if(path==="upload"){
      expect(headers.get("content-type")).toBe(NATIVE_ATTACHMENT_CONTENT_TYPE);expect(headers.get("content-disposition")).toBeNull();
      const proof=JSON.parse(Buffer.from(headers.get("x-incommon-native-media-proof")!,"base64url").toString("utf8"));const payload=JSON.parse(proof.payload);
      expect(payload).toMatchObject({generation:scope.generation,groupId:scope.groupId,rosterHash:scope.rosterHash,epoch:1,id,size:(init.body as Uint8Array).byteLength});expect(proof.conversationId).toBe(scope.conversationId);expect(payload).not.toHaveProperty("conversationId");
      stored=Uint8Array.from(init.body as Uint8Array);return Response.json({id});
    }
    if(path==="read")return new Response(stored,{headers:{"content-type":NATIVE_ATTACHMENT_CONTENT_TYPE,"content-length":String(stored.length)}});
    throw Error("unexpected fixture route");
  });
  vi.stubGlobal("fetch",send);
  return {device,send,observed,stored:()=>stored,options:{device,scope,apiOrigin:()=>origin}};
}
afterEach(()=>vi.unstubAllGlobals());
describe("native fixed-pair media browser port",()=>{
  it("sends only real WASM ciphertext and proof-bound opaque metadata; file descriptor stays local",async()=>{
    const f=fixture();const file=new NodeFile([body],name,{type:mime}) as unknown as File;
    const payload=await uploadNativeAttachment(file,nativeDmMediaPort(f.options));
    const parsed=readAuthenticatedNativeAttachment(payload)!;expect(parsed.attachment.id).toBe(id);
    expect(f.stored().length).toBe(new TextEncoder().encode(body).length);
    const recipient=nativeDmMediaPort({...f.options,delivery:{id,receipt:crypto.randomUUID(),seq:2}});
    const result=await downloadNativeAttachment(payload,recipient);expect(result.name).toBe(name);expect(result.blob.type).toBe(NATIVE_ATTACHMENT_CONTENT_TYPE);expect(await result.blob.text()).toBe(body);
    expect(f.device.signOperation.mock.calls.map(call=>call[1])).toEqual(["mediaReserve","mediaUpload","mediaRead"]);
    for(const marker of [name,mime,body,parsed.attachment.encryption.key.k,parsed.attachment.encryption.iv])expect(f.observed.join("\n")).not.toContain(marker);
    payload.fill(0);
  });
  it("rejects unrelated download ID, pre-aborted scope and oversized file before any request",async()=>{
    const f=fixture(),port=nativeDmMediaPort(f.options);
    await expect(port.downloadCiphertext(id)).rejects.toThrow();
    await expect(port.uploadCiphertext(new Uint8Array(NATIVE_DM_MEDIA_MAX_BYTES+1))).rejects.toThrow();
    await expect(port.uploadCiphertext(new Uint8Array(1),AbortSignal.abort())).rejects.toThrow();
    expect(f.send).not.toHaveBeenCalled();
  });
  it("never forwards an unrecognized or nonopaque reservation receipt",async()=>{
    const f=fixture();const original=f.send.getMockImplementation()!;
    f.send.mockImplementation(async(url,init)=>url.endsWith("/reserve")?Response.json({id,url:"https://foreign.invalid"}):original(url,init));
    await expect(nativeDmMediaPort(f.options).uploadCiphertext(randomBytes(31) as Uint8Array<ArrayBuffer>)).rejects.toThrow();
    expect(f.send.mock.calls.some(([url])=>url.endsWith("/upload"))).toBe(false);
  });
  it.each(["https://incommon.rocks","http://www.incommon.rocks","https://other.vercel.app","http://127.0.0.1:38349/api","https://untrusted.invalid"])("refuses nonlocal and noncanonical storage origin %s before any request",async api=>{
    const f=fixture(),port=nativeDmMediaPort({...f.options,scope:{...scope,protocol:3},apiOrigin:()=>api});
    await expect(port.uploadCiphertext(new Uint8Array([1]))).rejects.toThrow("NATIVE_MLS_MEDIA_UNAVAILABLE");
    expect(f.send).not.toHaveBeenCalled();
  });
  it("rejects switching the API origin after a challenge was issued",async()=>{
    const f=fixture();let api=origin;
    const send=f.send.getMockImplementation()!;
    f.send.mockImplementation(async(url,init)=>{const res=await send(url,init);api="https://other.invalid";return res;});
    const port=nativeDmMediaPort({...f.options,apiOrigin:()=>api});
    await expect(port.uploadCiphertext(new Uint8Array([1]))).rejects.toThrow();
    expect(f.send).toHaveBeenCalledOnce();expect(f.device.signOperation).not.toHaveBeenCalled();
  });
  it("refuses a loopback device or V2 protocol at the production hostname",async()=>{
    const f=fixture(),api="https://www.incommon.rocks";
    for(const protocol of [2,3] as const){
      const port=nativeDmMediaPort({...f.options,scope:{...scope,protocol},apiOrigin:()=>api});
      await expect(port.uploadCiphertext(new Uint8Array([1]))).rejects.toThrow();
    }
    expect(f.send).not.toHaveBeenCalled();
  });
  it("uses V3 signed operation domain and endpoint only for exact group scope",async()=>{
    const f=fixture(),v3={...f.options,scope:{...scope,protocol:3 as const}};
    await nativeDmMediaPort(v3).uploadCiphertext(new Uint8Array([1,2,3]));
    expect(f.device.signOperation.mock.calls.every(call=>call[4]===3)).toBe(true);
    expect(f.send.mock.calls.every(([url])=>url.includes("/media-v3/"))).toBe(true);
  });
});
