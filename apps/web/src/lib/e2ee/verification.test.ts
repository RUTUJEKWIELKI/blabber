import {describe,it,expect,vi} from "vitest";
import {VerificationFlow,type VerificationView} from "./verification";
import {VerificationPhase,type VerificationRequest} from "matrix-js-sdk/lib/crypto-api/verification.js";
function request(id:string) {
 const emoji:[string,string][]=Array.from({length:7},(_,i)=>[String(i),"emoji"]);
 const confirm=vi.fn().mockResolvedValue(undefined),cancel=vi.fn().mockResolvedValue(undefined);
 const verifier={on:vi.fn(),off:vi.fn(),verify:()=>new Promise(()=>{}),getShowSasCallbacks:()=>({sas:{emoji},confirm})};
 const r={transactionId:id,otherUserId:"@b:test.invalid",phase:VerificationPhase.Started,pending:true,initiatedByMe:true,verifier,cancel,on:vi.fn(),off:vi.fn()};
 return {r:r as unknown as VerificationRequest,raw:r,confirm,cancel,emoji};
}
describe("interactive verification is explicit and transaction-bound",()=>{
 it("binds all seven symbols to the live request and never confirms automatically",async()=>{
   let last:VerificationView|undefined;const f=new VerificationFlow(v=>{last=v}),a=request("A");
   f.track(a.r);expect(last?.phase).toBe("compare");expect(last?.emoji).toEqual(a.emoji);
   await expect(f.act("confirm")).rejects.toThrow("verification");await expect(f.act("confirm","B")).rejects.toThrow("verification");
   expect(a.confirm).not.toHaveBeenCalled();await f.act("confirm","A");expect(a.confirm).toHaveBeenCalledTimes(1);
 });
 it("refuses a second request instead of switching the displayed emoji",async()=>{
   const f=new VerificationFlow(()=>{}),a=request("A"),b=request("B"); f.track(a.r);f.track(b.r);
   expect(b.cancel).toHaveBeenCalledTimes(1);await f.act("confirm","A");expect(a.confirm).toHaveBeenCalledTimes(1);expect(b.confirm).not.toHaveBeenCalled();
 });
 it("refuses incomplete comparisons and rejects stale confirmations after close",async()=>{
   const f=new VerificationFlow(()=>{}),a=request("A");a.emoji.pop();f.track(a.r);
   await expect(f.act("confirm","A")).rejects.toThrow();f.clear();
   await expect(f.act("confirm","A")).rejects.toThrow();expect(a.confirm).not.toHaveBeenCalled();
 });
});

describe("comparison presentation lifecycle", () => {
  it("keeps the displayed symbols independent of later SDK updates", async () => {
    let last: VerificationView | undefined;
    const flow = new VerificationFlow(view => { last = view; }), a = request("A");
    flow.track(a.r);
    const original = a.emoji[3][0];
    a.emoji[3][0] = "changed";
    expect(last?.emoji?.[3][0]).toBe(original);
    await expect(flow.act("confirm", "A")).rejects.toThrow("verification");
    expect(a.confirm).not.toHaveBeenCalled();
  });

  it("requires a fresh transaction after a displayed comparison changes", async () => {
    let last: VerificationView | undefined;
    const flow = new VerificationFlow(view => { last = view; }), a = request("A");
    flow.track(a.r);
    const refresh = a.raw.on.mock.calls[0][1] as unknown as () => void;
    const original = a.emoji[3][1];
    a.emoji[3][1] = "new description"; refresh();
    expect(last?.phase).toBe("started");
    a.emoji[3][1] = original; refresh();
    await expect(flow.act("confirm", "A")).rejects.toThrow("verification");
    expect(a.confirm).not.toHaveBeenCalled();
    await flow.act("cancel", "A");
    expect(a.cancel).toHaveBeenCalledOnce();
  });

  it("submits a comparison only once even if the SDK re-emits the same state", async () => {
    let last: VerificationView | undefined;
    const flow = new VerificationFlow(view => { last = view; }), a = request("A");
    flow.track(a.r);
    const refresh = a.raw.on.mock.calls[0][1] as unknown as () => void;
    const first = flow.act("confirm", "A"); refresh();
    expect(last?.phase).toBe("started");
    await expect(flow.act("confirm", "A")).rejects.toThrow("verification");
    await first; expect(a.confirm).toHaveBeenCalledOnce();
  });

  it("does not act for an absent or different displayed transaction", async () => {
    const flow = new VerificationFlow(() => {}), a = request("A"); flow.track(a.r);
    await expect(flow.act("cancel")).rejects.toThrow("verification");
    await expect(flow.act("cancel","B")).rejects.toThrow("verification");
    expect(a.cancel).not.toHaveBeenCalled();
  });

  it("does not start a retired verifier if a pending start resolves after close", async () => {
    let release!: () => void;
    const a = request("A"), verify = vi.fn(() => Promise.resolve());
    const verifier = { ...a.raw.verifier, verify };
    const r = { ...a.raw, phase: VerificationPhase.Ready, verifier: undefined,
      startVerification: () => new Promise<typeof verifier>(resolve => { release = () => resolve(verifier); }) };
    const emit = vi.fn(), flow = new VerificationFlow(emit); flow.track(r as unknown as VerificationRequest);
    const start = flow.act("start", "A"); flow.clear(); release(); await start;
    expect(verify).not.toHaveBeenCalled(); expect(emit).toHaveBeenCalledTimes(1);
  });
});

describe("comparison readiness", () => {
  it.each(["", "  "])("does not present a blank SDK description", async description => {
    const emit = vi.fn(), flow = new VerificationFlow(emit), a = request("A");
    a.emoji[4][1] = description; flow.track(a.r);
    expect(emit).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "started", emoji: undefined }));
    await expect(flow.act("confirm", "A")).rejects.toThrow("verification");
    expect(a.confirm).not.toHaveBeenCalled();
  });

  it("allows a new, explicit comparison after closing the old one", async () => {
    const flow = new VerificationFlow(() => {}), a = request("A"), b = request("B");
    flow.track(a.r); await flow.act("confirm", "A"); flow.clear(); flow.track(b.r);
    await expect(flow.act("confirm", "A")).rejects.toThrow("verification");
    await flow.act("confirm", "B"); expect(b.confirm).toHaveBeenCalledOnce();
  });
});
