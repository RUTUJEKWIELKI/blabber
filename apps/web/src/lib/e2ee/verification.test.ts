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
