import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {openNativeStorage} from "./native-storage-open";
import {openBrowserJournalStore} from "./native-dm-journal";

let request:IDBOpenDBRequest;
const close=vi.fn(), abort=vi.fn(), upgrade=vi.fn(), createObjectStore=vi.fn(), transaction=vi.fn();
const open=()=>openNativeStorage("fixture",1,upgrade,"unavailable","busy");
const event = (type:"success"|"blocked"|"upgradeneeded"|"error") => request.dispatchEvent(new Event(type));
beforeEach(()=>{
  vi.useFakeTimers();vi.clearAllMocks();
  const events=new EventTarget();
  request=Object.assign(events,{result:{close,createObjectStore,transaction,objectStoreNames:{contains:()=>false}},transaction:{abort}}) as unknown as IDBOpenDBRequest;
  for (const type of ["success","blocked","upgradeneeded","error"] as const)
    events.addEventListener(type, ev=>request[`on${type}`]?.call(request,ev as IDBVersionChangeEvent));
  vi.stubGlobal("indexedDB",{open:vi.fn(()=>request)});
});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
describe("bounded native storage open",()=>{
  it("closes late handles after a blocked request and never upgrades the abandoned store",async()=>{
    const result=expect(open()).rejects.toThrow("busy");event("blocked");await result;
    event("upgradeneeded");event("success");
    expect(abort).toHaveBeenCalledOnce();expect(close).toHaveBeenCalledOnce();
    expect(upgrade).not.toHaveBeenCalled();
  });
  it("releases a stalled opener without touching devices, pins, or pending outbox entries",async()=>{
    const result=expect(openBrowserJournalStore()).rejects.toThrow("NATIVE_JOURNAL_UNAVAILABLE");
    await vi.advanceTimersByTimeAsync(15_000);await result;
    event("success");
    expect(close).toHaveBeenCalledOnce();expect(createObjectStore).not.toHaveBeenCalled();expect(transaction).not.toHaveBeenCalled();
  });
  it("does not let a timed-out request close a separate successful retry",async()=>{
    const oldRequest=request;
    const stale=expect(open()).rejects.toThrow("unavailable");
    await vi.advanceTimersByTimeAsync(15_000);await stale;
    const secondClose=vi.fn();
    const fresh={result:{close:secondClose}} as unknown as IDBOpenDBRequest;
    vi.mocked(indexedDB.open).mockReturnValue(fresh);
    const retry=open();fresh.onsuccess!.call(fresh,new Event("success"));
    expect(await retry).toBe(fresh.result);
    oldRequest.onsuccess!.call(oldRequest,new Event("success"));
    expect(close).toHaveBeenCalledOnce();expect(secondClose).not.toHaveBeenCalled();
    fresh.result.onversionchange!.call(fresh.result,new Event("versionchange") as IDBVersionChangeEvent);
    expect(secondClose).toHaveBeenCalledOnce();
  });
  it("settles once on error and never resets an existing store",async()=>{
    const result=expect(open()).rejects.toThrow("unavailable");event("error");await result;
    expect(vi.getTimerCount()).toBe(0);
    expect(transaction).not.toHaveBeenCalled();expect(upgrade).not.toHaveBeenCalled();
  });
});
