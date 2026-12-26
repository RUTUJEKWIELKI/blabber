// Private browser harness exposing only normal application actions.
import { nativeGroup } from "../src/lib/e2ee/native-group";
import { prepareNativeProductionBrowser,confirmNativeProductionBrowserDocument } from "../src/lib/e2ee/native-production-browser";
globalThis.incommonFixture={
  prepare:prepareNativeProductionBrowser, confirm:confirmNativeProductionBrowserDocument,
  async act(owner,cid,action,file){
    const request=action.kind==="sendAttachment"?{...action,file:new File([file.body],file.name,{type:"text/plain"})}:action;
    const r=await nativeGroup(owner,cid,request);
    return {self:r.self.deviceId,pin:r.fingerprint,head:r.status.restartFrom,state:r.status.state,media:r.status.mediaV1Available===true,
      closed:r.status.plaintextWritesClosed,verified:r.locallyVerified,canSend:r.canSend,messages:r.messages,
      ...(r.download?{download:{name:r.download.name,type:r.download.blob.type,body:await r.download.blob.text()}}:{})};
  },
};
