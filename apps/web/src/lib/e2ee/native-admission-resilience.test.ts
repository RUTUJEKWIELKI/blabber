import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readProductionAdmission, writeProductionConsent, prepareProductionConversation } from "./native-production-admission";
import { readGroupAdmission, checkGroupDeviceAdmission, filePreference, writeGroupConsent } from "./native-production-group-admission";

const dm = {eligible:true,mode:"ready",accountApproved:true,accountWideDm:true,ownApproved:true,peerApproved:true,acceptingNew:true};
const group = {...dm, mode:"opt-in" as const,converted:false,rosterVersion:4,memberIds:["alpha","beta"]};
const {accountWideDm: _unused, ...validGroup} = group;
const ok = (body:unknown) => ({ok:true,status:200,headers:new Headers(), json:async()=>body});
const gateway = (status = 503, headers?:HeadersInit) => ({ok:false,status, headers:new Headers(headers),json:async()=>({error:"unavailable"})});
const fetcher=vi.fn();
let ctl:AbortController;
let testNow = Date.UTC(2026,0,1);
beforeEach(()=>{
  vi.useFakeTimers(); vi.setSystemTime(testNow += 20 * 60_000); localStorage.clear(); ctl=new AbortController(); fetcher.mockReset();
  vi.stubGlobal("location",new URL("https://www.incommon.rocks/messages"));
  vi.stubGlobal("isSecureContext",true); vi.stubGlobal("fetch",fetcher);
});
afterEach(()=>{ vi.restoreAllMocks();vi.unstubAllGlobals();vi.useRealTimers(); });

describe("production admission recovery boundary",()=>{
  it("rechecks the same owner/room after a gateway failure, without replaying writes",async()=>{
    fetcher.mockResolvedValueOnce(gateway()).mockResolvedValueOnce(ok(dm));
    const admission=readProductionAdmission("alpha","room",ctl.signal);
    await vi.advanceTimersByTimeAsync(126);
    expect(await admission).toEqual(dm); expect(fetcher).toHaveBeenCalledTimes(2);
    for(const [url,opts] of fetcher.mock.calls) {
      expect(url.pathname).toBe("/api/secure-messages/mls/production-admission");
      expect(opts.cache).toBe("no-store");
      expect(JSON.parse(opts.body)).toEqual({expectedOwnerId:"alpha",conversationId:"room",accountDefaultsVersion:1});
    }
  });
  it("recovers a group read from a network interruption using the fresh roster, never the previous result", async()=>{
    fetcher.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(ok(validGroup));
    const result=readGroupAdmission("alpha","group",ctl.signal);
    await vi.advanceTimersByTimeAsync(125);
    expect(await result).toEqual(validGroup);
    expect(fetcher.mock.calls.map(([url])=>url.pathname)).toEqual(Array(2).fill("/api/secure-messages/mls/production-group-admission"));
    fetcher.mockResolvedValueOnce(ok({...validGroup,memberIds:["beta","gamma"]}));
    await expect(readGroupAdmission("alpha","group",ctl.signal)).rejects.toThrow("unavailable");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("performs only one failed transport retry, including under repeated outage", async()=>{
    fetcher.mockResolvedValue(gateway(504));
    const outcome=expect(checkGroupDeviceAdmission("alpha",ctl.signal)).rejects.toThrow("unavailable");
    await vi.advanceTimersByTimeAsync(5_000); await outcome;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it.each([401,403,404,409,429,500])("never retries HTTP %i or guesses the response",async status=>{
    fetcher.mockResolvedValue(gateway(status));
    await expect(readProductionAdmission("alpha","room",ctl.signal)).rejects.toThrow("unavailable");
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("respects Retry-After even on a gateway error",async()=>{
    fetcher.mockResolvedValue(gateway(503,{"Retry-After":"60"}));
    await expect(readGroupAdmission("alpha","group",ctl.signal)).rejects.toThrow("unavailable");
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each([429,503])("honors HTTP %i across room, account, remount and consent without ever replaying a write",async status=>{
    fetcher.mockResolvedValueOnce(gateway(status,{"Retry-After":"30"})).mockResolvedValue(ok(dm));
    const deadline=Date.now()+30_000, wait={quota:"dm",until:deadline};
    await expect(readProductionAdmission("alpha","one",ctl.signal)).rejects.toMatchObject(wait);
    await expect(readProductionAdmission("alpha",undefined,ctl.signal)).rejects.toMatchObject(wait);
    await expect(readProductionAdmission("beta","two",ctl.signal)).rejects.toMatchObject(wait);
    await expect(writeProductionConsent("alpha","one","approve",ctl.signal)).rejects.toMatchObject(wait);
    expect(fetcher).toHaveBeenCalledOnce();
    // A freshly loaded document starts with empty memory and the same storage.
    vi.resetModules(); const fresh=await import("./native-production-admission");
    await expect(fresh.readProductionAdmission("beta","two",ctl.signal)).rejects.toMatchObject(wait);
    expect(Object.values(localStorage)).toEqual([String(deadline)]);
    await vi.advanceTimersByTimeAsync(29_999);
    await expect(fresh.readProductionAdmission("beta","two",ctl.signal)).rejects.toMatchObject(wait);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledOnce(); // expiry never runs queued work
    await expect(fresh.readProductionAdmission("beta","two",ctl.signal)).resolves.toEqual(dm);
    expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toMatchObject({expectedOwnerId:"beta",conversationId:"two"});
    fetcher.mockResolvedValueOnce(gateway(403));
    await expect(fresh.readProductionAdmission("beta","two",ctl.signal)).rejects.toThrow("unavailable");
    expect(fetcher).toHaveBeenCalledTimes(3); // no positive cache
  });
  it("honors an HTTP date on writes and keeps an unrelated group quota independent",async()=>{
    fetcher.mockResolvedValueOnce(gateway(429,{"Retry-After":new Date(Date.now()+20_000).toUTCString()})).mockResolvedValueOnce(ok(validGroup));
    await expect(writeProductionConsent("alpha","one","withdraw",ctl.signal)).rejects.toMatchObject({quota:"dm",until:Date.now()+20_000});
    await expect(readProductionAdmission("alpha","one",ctl.signal)).rejects.toThrow("unavailable");
    await expect(readGroupAdmission("alpha","group",ctl.signal)).resolves.toEqual(validGroup);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("continues blocking requests in memory when browser storage is unavailable",async()=>{
    vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new Error("storage disabled");});
    vi.spyOn(Storage.prototype,"getItem").mockImplementation(()=>{throw new Error("storage disabled");});
    fetcher.mockResolvedValueOnce(gateway(429,{"Retry-After":"invalid"}));
    const wait={quota:"dm",until:Date.now()+60_000};
    await expect(readProductionAdmission("alpha","one",ctl.signal)).rejects.toMatchObject(wait);
    await expect(readProductionAdmission("alpha","one",ctl.signal)).rejects.toMatchObject(wait);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("never retries consent, group roster changes, media preferences or outbox/message operations",async()=>{
    fetcher.mockResolvedValue(gateway());
    for(const action of [
      ()=>writeProductionConsent("alpha","room","approve",ctl.signal),
      ()=>prepareProductionConversation("alpha","room",ctl.signal),
      ()=>writeGroupConsent("alpha","group",validGroup,"withdraw",ctl.signal),
      ()=>filePreference("alpha",ctl.signal,"approve"),
    ]) await expect(action()).rejects.toThrow("unavailable");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetcher.mock.calls.map(([url])=>url.pathname.split("/").at(-1))).toEqual([
      "production-consent","production-prepare","production-group-consent","production-media-preference",
    ]);
  });
  it("reads a disabled media preference without ever approving it",async()=>{
    fetcher.mockResolvedValueOnce(gateway()).mockResolvedValueOnce(ok({enabled:false}));
    const answer=filePreference("alpha",ctl.signal);
    await vi.advanceTimersByTimeAsync(125);
    expect(await answer).toBe(false);
    for(const [,init] of fetcher.mock.calls) expect(JSON.parse(init.body)).toEqual({expectedOwnerId:"alpha"});
  });
  it("does not spin while offline or start a retry after the network goes offline", async()=>{
    const online=vi.spyOn(navigator,"onLine","get").mockReturnValue(true);
    fetcher.mockRejectedValue(new TypeError("fetch failed"));
    const outcome=expect(readProductionAdmission("alpha","room",ctl.signal)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1); online.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(1000); await outcome;
    expect(fetcher).toHaveBeenCalledOnce();
    await expect(readGroupAdmission("alpha","group",ctl.signal)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("ignores a late valid group response after logout or a switch during parsing",async()=>{
    let finish!: (value:unknown)=>void;
    fetcher.mockResolvedValue({...ok(null),json:()=>new Promise(resolve=>{finish=resolve;})});
    const result=expect(readGroupAdmission("alpha","group",ctl.signal)).rejects.toMatchObject({name:"AbortError"});
    await vi.advanceTimersByTimeAsync(0); ctl.abort(); finish(validGroup);
    await result;
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("honors the overall deadline even if it fires during retry backoff",async()=>{
    const deadline=new AbortController();
    const timeout=vi.spyOn(AbortSignal,"timeout").mockReturnValue(deadline.signal);
    fetcher.mockResolvedValue(gateway());
    const result=expect(filePreference("alpha",ctl.signal)).rejects.toMatchObject({name:"TimeoutError"});
    await vi.advanceTimersByTimeAsync(1);deadline.abort(new DOMException("","TimeoutError"));
    await vi.advanceTimersByTimeAsync(1200);await result;
    expect(timeout).toHaveBeenCalledWith(15_000);expect(fetcher).toHaveBeenCalledOnce();
  });
});

it("coalesces simultaneous mini-chat and full-thread reads, but never caches the decision",async()=>{
  let complete!: (result:ReturnType<typeof ok>)=>void;
  fetcher.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;})).mockResolvedValue(ok(dm));
  const detached=new AbortController();
  const left=expect(readProductionAdmission("alpha","one",detached.signal)).rejects.toMatchObject({name:"AbortError"});
  const right=readProductionAdmission("alpha","one",ctl.signal);
  detached.abort(); await left;
  expect(fetcher).toHaveBeenCalledOnce();
  const independent=[readProductionAdmission("beta","one",ctl.signal),readProductionAdmission("alpha","two",ctl.signal)];
  complete(ok(dm)); expect(await right).toEqual(dm); await Promise.all(independent);
  await readProductionAdmission("alpha","one",ctl.signal);
  expect(fetcher).toHaveBeenCalledTimes(4);
});
it("never inherits a previous turn's uncompleted read, or one started before a mutation",async()=>{
  let complete!: (result:ReturnType<typeof ok>)=>void;
  fetcher.mockImplementationOnce(()=>new Promise(resolve=>{complete=resolve;})).mockResolvedValue(ok(dm));
  const first=readProductionAdmission("alpha","one",ctl.signal);
  const write=writeProductionConsent("alpha","one","withdraw",ctl.signal);
  const second=readProductionAdmission("alpha","one",ctl.signal);
  await Promise.resolve();
  const third=readProductionAdmission("alpha","one",ctl.signal);
  complete(ok(dm));await Promise.all([first,write,second,third]);
  expect(fetcher).toHaveBeenCalledTimes(4);
});
