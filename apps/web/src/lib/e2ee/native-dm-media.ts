import { z } from "zod";
import { exactNativeProductionOrigin } from "./native-preview-origin";
import { nativeGroupMediaEnabled } from "./native-dm-config";
import { NATIVE_ATTACHMENT_CONTENT_TYPE, type NativeAttachmentPort } from "./native-attachments";
import { base64url, type DeviceHandle } from "./native-dm-device.mjs";
export const NATIVE_DM_MEDIA_MAX_BYTES=3*1024*1024;

const token=z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const receiptSchema=z.strictObject({id:token});
const encode=new TextEncoder();
const invalid=()=>{throw Error("NATIVE_MLS_MEDIA_UNAVAILABLE");};
const digest=async(bytes:Uint8Array<ArrayBuffer>)=>base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
export type MediaScope={protocol?:2|3;conversationId:string;generation:number;groupId:string;rosterHash:string;epoch:1};
type Delivery={id:string;receipt:string;seq:number};
type Signer=Pick<DeviceHandle,"identity"|"signOperation">;

/** Authenticated native V2 loopback / V3 port. The only file bytes sent to the API are
 * ciphertext and its length/digest; filename, MIME, key, IV and descriptor
 * are never accepted as a transport argument. No storage URL or redirect. */
export function nativeDmMediaPort(options:{device:Signer;scope:MediaScope;apiOrigin:()=>string;delivery?:Delivery}):NativeAttachmentPort {
  const {device,scope,apiOrigin,delivery}=options;
  const protocol=scope.protocol??2;
  const PREFIX=`/api/secure-messages/mls/media-v${protocol}/`;
  const exactScope={generation:scope.generation,groupId:scope.groupId,rosterHash:scope.rosterHash,epoch:scope.epoch};
  const fixedOrigin=apiOrigin();
  const production=exactNativeProductionOrigin(fixedOrigin)!==null;
  function loopback(raw:string) {
    try {
      const url=new URL(raw);
      return url.origin===raw && ["http:","https:"].includes(url.protocol) && ["localhost","127.0.0.1","[::1]"].includes(url.hostname);
    } catch { return false; }
  }
  function active(signal?:AbortSignal){
    if(signal?.aborted||apiOrigin()!==fixedOrigin)invalid();
    if(production) {
      if(protocol!==3 || device.identity.origin!==fixedOrigin || !nativeGroupMediaEnabled())invalid();
    } else if(!loopback(fixedOrigin)||!loopback(device.identity.origin))invalid();
  }
  async function send(path:string,body:BodyInit,headers:Record<string,string>,signal?:AbortSignal){
    active(signal);
    const response=await fetch(fixedOrigin+PREFIX+path,{method:"POST",body,headers,credentials:production?"same-origin":"include",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",
      signal:AbortSignal.any([AbortSignal.timeout(20000),...(signal?[signal]:[])])});
    active(signal);
    if(!response.ok||response.redirected)invalid();
    return response;
  }
  async function json(path:string,body:object,signal?:AbortSignal){
    const result=await send(path,JSON.stringify(body),{"Content-Type":"application/json"},signal);
    const returned=await result.json();active(signal);return returned;
  }
  async function proof(action:string,value:object,signal?:AbortSignal){
    const payload=JSON.stringify({...exactScope,...value}),payloadDigest=await digest(encode.encode(payload));
    const selectors={expectedOwnerId:device.identity.expectedOwnerId,deviceId:device.identity.deviceId,conversationId:scope.conversationId,action,payloadDigest,payload};
    const offer=await json("challenge",selectors,signal);
    const signature=await device.signOperation(offer,action,scope.conversationId,payloadDigest,protocol);
    active(signal);return {...selectors,challengeId:offer.challengeId,signature};
  }
  return {
    async uploadCiphertext(ciphertext,signal){
      active(signal);if(delivery||ciphertext.byteLength<1||ciphertext.byteLength>NATIVE_DM_MEDIA_MAX_BYTES)invalid();
      const size=ciphertext.byteLength,cipherDigest=await digest(ciphertext),reservation={receipt:crypto.randomUUID(),size,cipherDigest};
      // Do not automatically retry uncertain storage operations or create a
      // second file key/message. The server lease expires or is retired; a
      // separately reviewed durable file outbox may later retry exact bytes.
      const reserved=receiptSchema.parse(await json("reserve",await proof("mediaReserve",reservation,signal),signal));
      const authorized=await proof("mediaUpload",{id:reserved.id,size,cipherDigest},signal);
      const result=await send("upload",ciphertext,{"Content-Type":NATIVE_ATTACHMENT_CONTENT_TYPE,
        "X-Incommon-Native-Media-Proof":base64url(encode.encode(JSON.stringify(authorized)))},signal);
      const accepted=receiptSchema.parse(await result.json());active(signal);if(accepted.id!==reserved.id)invalid();
      return {id:accepted.id};
    },
    async downloadCiphertext(id,signal){
      active(signal);
      if(!delivery||id!==delivery.id||!token.safeParse(id).success)return invalid();
      const authorized=await proof("mediaRead",{id,receipt:delivery.receipt,seq:delivery.seq},signal);
      return send("read",JSON.stringify(authorized),{"Content-Type":"application/json"},signal);
    },
  };
}
