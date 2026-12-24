import { VerificationPhase, VerificationRequestEvent, VerifierEvent, type VerificationRequest, type Verifier } from "matrix-js-sdk/lib/crypto-api/verification.js";
import { fail } from "./policy";

type Symbols = [string, string][];
export interface VerificationView {
  phase: "requested"|"ready"|"started"|"compare"|"done"|"cancelled"; peer: string;
  incoming: boolean; emoji?: Symbols; transaction?: string;
}
export type VerificationAction = "accept"|"start"|"confirm"|"cancel";

function copySymbols(emoji?: Symbols): Symbols | undefined {
  if (!emoji || emoji.length !== 7) return;
  const copy: Symbols = [];
  for (const pair of emoji) {
    if (!Array.isArray(pair) || pair.length !== 2 ||
        typeof pair[0] !== "string" || !pair[0].trim() ||
        typeof pair[1] !== "string" || !pair[1].trim()) return;
    copy.push([pair[0], pair[1]]);
  }
  return copy;
}

function sameSymbols(a: Symbols, b: Symbols): boolean {
  return a.every(([symbol, name], i) => symbol === b[i][0] && name === b[i][1]);
}

/** Presents the SDK's comparison. It does not derive keys or make trust decisions for the SDK. */
export class VerificationFlow {
  private request?: VerificationRequest;
  private running?: Verifier;
  private comparison?: { verifier: Verifier; transaction: string; emoji: Symbols };
  private comparisonInvalidated = false;
  private confirmationSent = false;
  constructor(private readonly emit: (state: VerificationView)=>void) {}

  private readonly refresh = () => {
    const r = this.request; if (!r) return;
    const v = r.verifier;
    if (r.phase === VerificationPhase.Started && v) this.run(r, v);
    const symbols = copySymbols(v?.getShowSasCallbacks()?.sas.emoji);
    const candidate = r.phase === VerificationPhase.Started && r.pending && v && r.transactionId && symbols
      ? { verifier: v, transaction: r.transactionId, emoji: symbols } : undefined;
    // Keep an independent snapshot of the exact comparison the person saw. A UI refresh or
    // mutable SDK callback must not silently replace it inside the same transaction.
    if (this.comparison && (!candidate || this.comparison.verifier !== candidate.verifier ||
        this.comparison.transaction !== candidate.transaction || !sameSymbols(this.comparison.emoji, candidate.emoji))) {
      this.comparisonInvalidated = true;
    }
    if (candidate && !this.comparison && !this.comparisonInvalidated) this.comparison = candidate;
    const phase: VerificationView["phase"] = r.phase === VerificationPhase.Done ? "done" : r.phase === VerificationPhase.Cancelled ? "cancelled" :
      candidate && !this.confirmationSent && !this.comparisonInvalidated ? "compare" : r.phase === VerificationPhase.Started ? "started" :
      r.phase === VerificationPhase.Ready ? "ready" : "requested";
    this.emit({ phase, peer:r.otherUserId, incoming:!r.initiatedByMe,
      transaction:r.transactionId, emoji:phase === "compare" ? copySymbols(this.comparison?.emoji) : undefined });
  };

  private run(r: VerificationRequest, v: Verifier) {
    if (this.running === v || this.request !== r || !r.pending) return;
    this.running?.off(VerifierEvent.ShowSas,this.refresh);
    this.running = v; v.on(VerifierEvent.ShowSas,this.refresh);
    const settled = () => { if (this.request === r && this.running === v) this.refresh(); };
    void v.verify().then(settled,settled);
  }

  track(r: VerificationRequest) {
    if (this.request === r) return;
    if (this.request?.pending) { void r.cancel().catch(()=>{}); return; }
    this.clear(); this.request = r; r.on(VerificationRequestEvent.Change,this.refresh); this.refresh();
  }
  get busy() { return this.request?.pending === true; }

  async act(action: VerificationAction, expectedTransaction?:string) {
    const r=this.request;
    if (!r?.pending || !expectedTransaction || r.transactionId !== expectedTransaction) fail("verification");
    switch(action) {
      case "accept": if(r.initiatedByMe || r.phase !== VerificationPhase.Requested) fail("verification"); await r.accept(); break;
      case "start": if(r.phase !== VerificationPhase.Ready) fail("verification"); this.run(r,await r.startVerification("m.sas.v1")); break;
      case "cancel": await r.cancel(); break;
      case "confirm": {
        const cb=r.verifier?.getShowSasCallbacks();
        const symbols=copySymbols(cb?.sas.emoji), shown=this.comparison;
        if (!cb || !symbols || !shown || shown.verifier!==r.verifier || shown.transaction!==expectedTransaction ||
            !sameSymbols(shown.emoji,symbols) || this.confirmationSent || this.comparisonInvalidated ||
            r.phase!==VerificationPhase.Started) fail("verification");
        this.confirmationSent=true; this.refresh(); await cb.confirm(); break;
      }
    }
  }

  clear() {
    this.request?.off(VerificationRequestEvent.Change,this.refresh); this.running?.off(VerifierEvent.ShowSas,this.refresh);
    this.request=undefined;this.running=undefined;this.comparison=undefined;
    this.comparisonInvalidated=false;this.confirmationSent=false;
  }
}
