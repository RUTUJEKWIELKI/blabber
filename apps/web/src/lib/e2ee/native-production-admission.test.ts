import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { requiresProductionDmAdmission,approveProductionDmDefault,prepareProductionConversation,readProductionAdmission,writeProductionConsent } from "./native-production-admission";
const status={eligible:true,mode:"opt-in",accountApproved:false,accountWideDm:false,ownApproved:false,peerApproved:false,acceptingNew:true};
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
    expect(opts).toMatchObject({method:"POST",credentials:"same-origin",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store",body:JSON.stringify({expectedOwnerId:"owner-a",accountDefaultsVersion:1,conversationId:"room-a"})});
  });
  it.each(["https://incommon.rocks","https://www.incommon.rocks.attacker.invalid","http://www.incommon.rocks","https://preview.invalid"])("rejects foreign or insecure %s",async origin=>{
    vi.stubGlobal("location",new URL(origin));
    await expect(readProductionAdmission("owner-a")).rejects.toThrow("unavailable");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not automatically include a room when approving the account",async()=>{
    await writeProductionConsent("owner-a",undefined,"approve");
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({expectedOwnerId:"owner-a",accountDefaultsVersion:1,decision:"approve"});
  });
  it("negotiates the account default and never sends per-room approvals for preparation",async()=>{
    await approveProductionDmDefault("owner-a");
    await prepareProductionConversation("owner-a","room-a");
    const [[,grant],[url,prepare]]=fetcher.mock.calls;
    expect(JSON.parse(grant.body)).toEqual({expectedOwnerId:"owner-a",accountDefaultsVersion:1,decision:"approve",scope:"all-private-dms-v1"});
    expect(url.pathname).toBe("/api/secure-messages/mls/production-prepare");
    expect(JSON.parse(prepare.body)).toEqual({expectedOwnerId:"owner-a",accountDefaultsVersion:1,conversationId:"room-a"});
  });
  it("rejects an old server reply instead of inferring the account setting",async()=>{
    const {accountWideDm,...old}=status;expect(accountWideDm).toBe(false);
    fetcher.mockResolvedValue({ok:true,status:200,json:async()=>old});
    await expect(readProductionAdmission("owner-a","room-a")).rejects.toThrow();
  });
  it("does not replay a failed write or expose it as successful",async()=>{
    fetcher.mockResolvedValue({ok:false,status:403,json:async()=>({error:"step_up_required"})});
    await expect(writeProductionConsent("owner-a","room-a","approve")).rejects.toMatchObject({code:"step_up_required"});
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("checks account policy for incoming requests and newly opened DMs before allowing a plaintext writer",()=>{
    for(const conversation of [{type:"dm",myStatus:"request",participants:[]},{type:"dm",myStatus:"active",participants:[{status:"request"}]},{type:"dm"}])
      expect(requiresProductionDmAdmission(true,conversation)).toBe(true);
    for(const type of ["group","channel"])expect(requiresProductionDmAdmission(true,{type})).toBe(false);
    expect(requiresProductionDmAdmission(false,{type:"dm"})).toBe(false);
  });
  it("exposes a pending-write conflict only for explicit account-default activation",async()=>{
    fetcher.mockResolvedValue({ok:false,status:409,json:async()=>({error:"pending_legacy_writes"})});
    await expect(approveProductionDmDefault("owner-a")).rejects.toMatchObject({code:"pending_legacy_writes"});
    await expect(prepareProductionConversation("owner-a","room-a")).rejects.toMatchObject({code:"unavailable"});
  });
  it("rejects malformed or unknown statuses",async()=>{
    fetcher.mockResolvedValue({ok:true,status:200,json:async()=>({...status,mode:"encrypted"})});
    await expect(readProductionAdmission("owner-a")).rejects.toThrow();
  });
});
