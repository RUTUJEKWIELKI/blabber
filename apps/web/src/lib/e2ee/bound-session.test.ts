import {afterEach,describe,expect,it,vi} from "vitest";
import {connectBound,parseBoundSession,resetBound} from "./bound-session";
const server = vi.hoisted(()=>vi.fn(()=>location.origin));
vi.mock("@/lib/server-url",()=>({getServerOrigin:server}));
afterEach(()=>{vi.unstubAllGlobals();server.mockReset();server.mockImplementation(()=>location.origin);});
const origin="https://matrix.example.test";
const valid={homeserverOrigin:origin,userId:"@inc_actor:pilot.invalid",deviceId:"INC_12345678-1234-4a34-a234-123456789012",accessToken:"synthetic-token",deviceBinding:"a".repeat(43)};
describe("bound account session",()=>{
  it("returns only the expected device-scoped response",()=>expect(parseBoundSession({...valid,unrelated:"discard"},origin)).toEqual(valid));
  for(const [key,value] of [["homeserverOrigin","https://other.invalid"],["userId","https://other.invalid"],["deviceBinding","bad"],["deviceId","*"],["deviceId","INC_"+"-".repeat(36)],["accessToken",""]])it(`rejects invalid ${key}`,()=>expect(()=>parseBoundSession({...valid,[key]:value},origin)).toThrow("signin-failed"));
  it("only sends enrollment and its expected owner to Incommon, never the Matrix origin",async()=>{
    const send=vi.fn(async(_url:URL,_opts: RequestInit)=>Response.json(valid));vi.stubGlobal("fetch",send);
    expect(await connectBound("owner",origin,valid.deviceBinding)).toEqual(valid);
    const [url, options]=send.mock.calls[0]!;
    expect(url.origin).toBe(location.origin);expect(url.pathname).toBe("/api/secure-messages/session");
    expect(options).toMatchObject({method:"POST",credentials:"include",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer"});
    expect(JSON.parse(String(options.body))).toEqual({expectedOwnerId:"owner",expectedHomeserverOrigin:origin,deviceBinding:valid.deviceBinding});
  });
  it("rejects a configured non-local API origin before sending any browser credentials",async()=>{
    server.mockReturnValue("https://elsewhere.test");
    const send=vi.fn();vi.stubGlobal("fetch",send);
    await expect(connectBound("owner",origin,null)).rejects.toThrow("unavailable");expect(send).not.toHaveBeenCalled();
  });
  it("never treats a damaged or replaced stored binding as a new enrollment",async()=>{
    const send=vi.fn(async()=>Response.json(valid));vi.stubGlobal("fetch",send);
    await expect(connectBound("owner",origin,"")).rejects.toThrow("device-binding-invalid");expect(send).not.toHaveBeenCalled();
    await expect(connectBound("owner",origin,"b".repeat(43))).rejects.toThrow("device-binding-invalid");
  });
  it("accepts a reset response only for a different identity generation",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>Response.json(valid)));
    await expect(resetBound(valid.userId,origin)).rejects.toThrow("reset-blocked");
    expect(await resetBound("@old:pilot.invalid",origin)).toEqual(valid);
  });
});
