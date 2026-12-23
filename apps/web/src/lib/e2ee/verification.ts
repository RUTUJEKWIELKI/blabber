import { VerificationPhase, VerificationRequestEvent, VerifierEvent, type VerificationRequest, type Verifier } from "matrix-js-sdk/lib/crypto-api/verification.js";
import { fail } from "./policy";
export interface VerificationView {
  phase: "requested"|"ready"|"started"|"compare"|"done"|"cancelled"; peer: string;
  incoming: boolean; emoji?: [string,string][]; transaction?: string;
}
export type VerificationAction = "accept"|"start"|"confirm"|"cancel";
export class VerificationFlow {
  private request?: VerificationRequest;
  private running?: Verifier;
  private displayed?: Verifier;
  constructor(private readonly emit: (state: VerificationView)=>void) {}
  private readonly refresh = () => {
    const r = this.request; if (!r) return;
    if (r.phase === VerificationPhase.Started && r.verifier && this.running !== r.verifier) {
      this.run(r.verifier);
    }
    const symbols = r.verifier?.getShowSasCallbacks()?.sas.emoji;
    const phase: VerificationView["phase"] = r.phase === VerificationPhase.Done ? "done" : r.phase === VerificationPhase.Cancelled ? "cancelled" :
      r.phase === VerificationPhase.Started && symbols?.length === 7 ? "compare" : r.phase === VerificationPhase.Started ? "started" :
      r.phase === VerificationPhase.Ready ? "ready" : "requested";
    if (phase === "compare") this.displayed = r.verifier;
    this.emit({ phase, peer:r.otherUserId, incoming:!r.initiatedByMe,
      transaction:r.transactionId, emoji:phase === "compare" ? symbols : undefined });
  };
  private run(v: Verifier) {
    if (this.running === v) return;
    this.running = v; v.on(VerifierEvent.ShowSas,this.refresh);
    void v.verify().then(this.refresh,this.refresh);
  }
  track(r: VerificationRequest) {
    if (this.request === r) return;
    if (this.request?.pending) { void r.cancel().catch(()=>{}); return; }
    this.clear(); this.request = r; r.on(VerificationRequestEvent.Change,this.refresh); this.refresh();
  }
  get busy() { return this.request?.pending === true; }
  async act(action: VerificationAction, expectedTransaction?:string) {
    const r=this.request; if (!r?.pending || (expectedTransaction && r.transactionId !== expectedTransaction)) fail("verification");
    switch(action) {
      case "accept": if(r.initiatedByMe || r.phase !== VerificationPhase.Requested) fail("verification"); await r.accept(); break;
      case "start": if(r.phase !== VerificationPhase.Ready) fail("verification"); this.run(await r.startVerification("m.sas.v1")); break;
      case "cancel": await r.cancel(); break;
      case "confirm": {
        const cb=r.verifier?.getShowSasCallbacks();
        if (!expectedTransaction || r.transactionId !== expectedTransaction || !cb || cb.sas.emoji?.length!==7 || this.displayed!==r.verifier || r.phase!==VerificationPhase.Started) fail("verification");
        this.displayed=undefined; await cb.confirm();break;
      }
    }
  }
  clear() {
    this.request?.off(VerificationRequestEvent.Change,this.refresh); this.running?.off(VerifierEvent.ShowSas,this.refresh);
    this.request=undefined;this.running=undefined;this.displayed=undefined;
  }
}
