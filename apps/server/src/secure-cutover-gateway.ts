/** Refuse accidental activation against the ordinary isolated pilot gateway.
 * This fixed readiness marker supplements operator review; it is not proof
 * that every route is fenced or that the deployment can't be misconfigured.
 * Caller passes createInboxRelay's operator-pinned public origin only.
 */
export async function assertCutoverGateway(origin:string,request:typeof fetch=fetch):Promise<void>{
  try{
    const response=await request(origin+"/_incommon/managed-send-gate-v1",{
      method:"GET",redirect:"error",cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(2500),
    });
    const reader=response.body?.getReader();
    if(response.status!==200||!reader){
      if(reader)await reader.cancel();
      throw new Error();
    }
    const chunks:Uint8Array[]=[];let total=0;
    try{
      while(true){
        const {done,value}=await reader.read();if(done)break;
        total+=value.byteLength;
        if(total>64){await reader.cancel();throw new Error();}
        chunks.push(value);
      }
    } finally {reader.releaseLock();}
    if(Buffer.concat(chunks).toString("utf8")!=="mapped-send-gate-v1")throw new Error();
  } catch {throw new Error("MANAGED_SEND_GATE_NOT_READY");}
}
