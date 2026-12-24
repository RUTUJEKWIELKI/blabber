import { requireNativeMls as require, type NativeMlsTx as Tx } from "./native-mls-dm";

/** Called ONLY inside the signed native send transaction after the encrypted
 * event has been inserted. PostgreSQL's deferred event check prevents a
 * partially bound send. No standalone/public bind procedure exists. */
async function bindNativeMedia(tx:Tx,protocol:2|3,input:{conversationId:string;generation:number;groupId:string;rosterHash:string;
  ownerId:string;deviceId:string;sessionId:string;receipt:string;seq:number;attachmentIds:readonly string[]}){
  if(!input.attachmentIds.length)return;
  require(input.attachmentIds.length===1,400,"invalid_request");
  const changed=await tx.$executeRaw`UPDATE "native_mls_media_object" SET state='attached',"eventReceipt"=${input.receipt},"eventSeq"=${input.seq}
    WHERE id=${input.attachmentIds[0]} AND protocol=${protocol} AND "conversationId"=${input.conversationId} AND generation=${input.generation}
    AND "groupId"=${input.groupId} AND "rosterHash"=${input.rosterHash} AND epoch=1 AND "ownerId"=${input.ownerId}
    AND "deviceId"=${input.deviceId} AND "sessionId"=${input.sessionId} AND state='complete'
    AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`;
  require(changed===1,409,"invalid_state");
}

export const bindNativeMlsV2Media=(tx:Tx,input:Parameters<typeof bindNativeMedia>[2])=>bindNativeMedia(tx,2,input);
export const bindNativeMlsV3Media=(tx:Tx,input:Parameters<typeof bindNativeMedia>[2])=>bindNativeMedia(tx,3,input);
