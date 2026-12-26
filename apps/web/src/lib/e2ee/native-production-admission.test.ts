import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { readProductionAdmission,writeProductionConsent } from "./native-production-admission";
const status={eligible:true,mode:"opt-in",accountApproved:false,ownApproved:false,peerApproved:false,acceptingNew:true};
const fetcher=vi.fn();
beforeEach(()=>{
  vi.stubGlobal("location",new URL("https://www.incommon.rocks/messages"));
  vi.stubGlobal("isSecureContext",true);
  fetcher.mockReset().mockResolvedValue({ok:true,status:200,json:async()=>status});
  vi.stubGlobal("fetch",fetcher);
});
afterEach(()=>vi.unstubAllGlobals());
describe("production E2EE consent transport",()=>{
  it("pins the exact HTTPS host and sends only viewer/room identifiers",async()=>{
    await expect(readProductionAdmission("owner-a","room-a")).resolves.toEqual(status);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url,opts]=fetcher.mock.calls[0]!;
    expect(url.toString()).toEqual("https://www.incommon.rocks/api/secure-messages/mls/production-admission");
    expect(opts).toMatchObject({method:"POST",credentials:"same-origin",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store",body:JSON.stringify({expectedOwnerId:"owner-a",conversationId:"room-a"})});
  });
  it.each(["https://incommon.rocks","https://www.incommon.rocks.attacker.invalid","http://www.incommon.rocks","https://preview.invalid"])("rejects foreign or insecure %s",async origin=>{
    vi.stubGlobal("location",new URL(origin));
    await expect(readProductionAdmission("owner-a")).rejects.toThrow("unavailable");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not automatically include a room when approving the account",async()=>{
    await writeProductionConsent("owner-a",undefined,"approve");
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({expectedOwnerId:"owner-a",decision:"approve"});
  });
  it("does not replay a failed write or expose it as successful",async()=>{
    fetcher.mockResolvedValue({ok:false,status:403,json:async()=>({error:"step_up_required"})});
    await expect(writeProductionConsent("owner-a","room-a","approve")).rejects.toMatchObject({code:"step_up_required"});
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("rejects malformed or unknown statuses",async()=>{
    fetcher.mockResolvedValue({ok:true,status:200,json:async()=>({...status,mode:"encrypted"})});
    await expect(readProductionAdmission("owner-a")).rejects.toThrow();
  });
});
