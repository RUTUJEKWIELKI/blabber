/** The discriminator is server-owned and independent of rollout flags. A
 * closed or contradictory thread must never re-enter the ordinary writer. */
export type ThreadTransport = "legacy" | "matrix" | "native" | "native-required" | "native-policy-required" | "closed-unknown" | "closed-conflict";
type Marker = { plaintextWritesClosed?: boolean; transport?: unknown; nativePolicyConverted?: boolean; legacyArchiveVisible?: boolean };
export function declaredThreadTransport(conversation?: Marker): ThreadTransport {
  const transport = conversation?.transport;
  // Global policy closes writers before any per-conversation physical marker.
  // Never infer that an unconverted native-policy thread is ordinary, even
  // if older transport fields are not yet closed.
  if (transport === "native-policy-required") return transport;
  if (conversation?.plaintextWritesClosed === true) {
    if (transport === "native" || transport === "native-required" || transport === "matrix") return transport;
    return "closed-unknown";
  }
  if (transport !== undefined && transport !== "legacy") return "closed-unknown";
  return "legacy";
}
/** Local high-water mark protects this mounted owner/thread against stale
 * query responses. The server's permanent SQL fence also protects reloads. */
export function retainThreadTransport(observed: ThreadTransport, incoming: ThreadTransport): ThreadTransport {
  if (observed === "closed-conflict" || incoming === "closed-conflict") return "closed-conflict";
  if (incoming === "legacy") return observed;
  if (observed === "legacy" || observed === "closed-unknown") return incoming;
  if (incoming === "closed-unknown") return observed;
  return observed === incoming ? observed : "closed-conflict";
}
export function canShowNativeLegacyArchive(mode: ThreadTransport, conversation?: Marker): boolean {
  return conversation?.plaintextWritesClosed === true && conversation.legacyArchiveVisible === true &&
    ((mode === "native" && conversation.transport === "native") ||
      (mode === "native-policy-required" && conversation.transport === "native-policy-required" && conversation.nativePolicyConverted === true));
}

export const THREAD_TRANSPORT_EVENT = "incommon:thread-transport-changed";
export const threadTransportStorageKey = (ownerId:string,conversationId:string) =>
  "incommon:thread-closed:v1:" + JSON.stringify([ownerId,conversationId]);
/** Only a non-secret local high-water marker, never a permission or key. */
export function parseStoredThreadTransport(value:string|null):ThreadTransport {
  if(value===null)return "legacy";
  if(value==="native"||value==="native-required"||value==="native-policy-required"||value==="matrix"||value==="closed-unknown"||value==="closed-conflict")return value;
  return "closed-conflict";
}
export function readStoredThreadTransport(ownerId:string,conversationId:string,storage?:Pick<Storage,"getItem">):ThreadTransport {
  try {return parseStoredThreadTransport((storage??window.localStorage).getItem(threadTransportStorageKey(ownerId,conversationId)));}
  catch {return "closed-conflict";}
}
export function storeClosedThreadTransport(ownerId:string,conversationId:string,mode:ThreadTransport,storage?:Pick<Storage,"getItem"|"setItem">):ThreadTransport {
  try {
    const local=storage??window.localStorage;
    const key=threadTransportStorageKey(ownerId,conversationId);
    const existing = local.getItem(key);
    const next=retainThreadTransport(parseStoredThreadTransport(existing),mode);
    if(next!=="legacy"&&existing!==next){
      local.setItem(key,next);
      if(!storage && typeof window!=="undefined") window.dispatchEvent(new CustomEvent(THREAD_TRANSPORT_EVENT,{detail:{ownerId,conversationId,mode:next}}));
    }
    return next;
  } catch{return "closed-conflict";}
}

/** A browser that cannot durably store a closure must not expose a writer.
 * Probe only at thread entry (not per list row); remove the harmless probe. */
export function readWritableThreadTransport(ownerId:string,conversationId:string,storage?:Pick<Storage,"getItem"|"setItem"|"removeItem">):ThreadTransport {
  try {
    const local=storage??window.localStorage;
    const mode=parseStoredThreadTransport(local.getItem(threadTransportStorageKey(ownerId,conversationId)));
    if(mode!=="legacy")return mode;
    const probe=threadTransportStorageKey(ownerId,conversationId)+":probe";
    local.setItem(probe,"1");
    if(local.getItem(probe)!=="1")return "closed-conflict";
    local.removeItem(probe);
    return "legacy";
  }catch{return "closed-conflict";}
}
