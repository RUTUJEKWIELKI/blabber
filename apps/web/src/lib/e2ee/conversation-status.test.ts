import {afterEach,describe,expect,it,vi} from "vitest";
import {activateBoundConversation,boundConversationStatus,mappedRoomFromStatus,parseSecureConversationStatus,restartBoundConversation,secureConversationAction,secureConversationStatus} from "./conversation-status";
const server=vi.hoisted(()=>vi.fn(()=>location.origin));
vi.mock("@/lib/server-url",()=>({getServerOrigin:server}));
afterEach(()=>{vi.unstubAllGlobals();server.mockReset();server.mockImplementation(()=>location.origin);});
const self="@fixturea:pilot.invalid", peer="@fixtureb:pilot.invalid";
const context={conversationId:"fixture-conversation",expectedOwnerId:"fixture-owner"};
const bound={...context,deviceBinding:"A".repeat(43)};
const pending={conversationId:context.conversationId,epoch:1,state:"pending",plaintextClosed:false,memberCount:2,consentCount:1,
  consented:true,roomId:null,generationRef:null};
const active={...pending,state:"active",plaintextClosed:true,consentCount:2,roomId:"!fixture:pilot.invalid",generationRef:"B".repeat(43),mxids:[peer,self]};
describe("secure conversation status",()=>{
  it("parses pending counts without exposing a room",()=>{
    const value=parseSecureConversationStatus(pending,context.conversationId);
    expect(value).toEqual(pending);
    expect(mappedRoomFromStatus(value,self)).toBeNull();
  });
  it("accepts an active bound mapping only with complete member consent and matching enrolled identity",()=>{
    const value=parseSecureConversationStatus(active,context.conversationId,true);
    expect(mappedRoomFromStatus(value,self)).toEqual({roomId:active.roomId,generationRef:active.generationRef,roster:[self,peer]});
    expect(()=>mappedRoomFromStatus(value,"@other:pilot.invalid")).toThrow("unsupported-room");
  });
  it("does not infer a joined room from an unbound active status",()=>{
    const value=parseSecureConversationStatus({...active,roomId:null,generationRef:null,mxids:undefined},context.conversationId);
    expect(value.state).toBe("active");
    expect(()=>mappedRoomFromStatus(value,self)).toThrow("unsupported-room");
  });
  it("rejects incomplete activation metadata instead of assuming an active mapping",()=>{
    expect(()=>parseSecureConversationStatus({...active,generationRef:null},context.conversationId,true)).toThrow("invalid");
    expect(()=>parseSecureConversationStatus({...active,consentCount:1},context.conversationId,true)).toThrow("invalid");
    expect(()=>parseSecureConversationStatus(active,context.conversationId,false)).toThrow("invalid");
  });
  it("returns no authorized mapping for an invalidated generation",()=>{
    const invalidated={...pending,state:"invalidated",plaintextClosed:true};
    expect(mappedRoomFromStatus(parseSecureConversationStatus(invalidated,context.conversationId,true),self)).toBeNull();
  });
  it("withholds the mapped room while the broker pauses a conversation",()=>{
    const paused={...active,state:"paused",roomId:null,generationRef:null,mxids:undefined};
    expect(mappedRoomFromStatus(parseSecureConversationStatus(paused,context.conversationId,true),self)).toBeNull();
  });
  it("uses only the Incommon origin and the exact owner context for status and consent",async()=>{
    const send=vi.fn(async(_url:URL,_init:RequestInit)=>Response.json(pending));vi.stubGlobal("fetch",send);
    await secureConversationStatus(context.conversationId,context.expectedOwnerId);
    await secureConversationAction("consent",{...context,epoch:1,agree:true});
    const [[first,one],[second,two]]=send.mock.calls;
    expect(first.origin).toBe(location.origin);expect(first.pathname).toBe("/api/secure-messages/conversations/status");
    expect(second.pathname).toBe("/api/secure-messages/conversations/consent");
    expect(one).toMatchObject({method:"POST",credentials:"include",redirect:"error",cache:"no-store"});
    expect(JSON.parse(String(one.body))).toEqual(context);
    expect(JSON.parse(String(two.body))).toEqual({...context,epoch:1,agree:true});
  });
  it("uses the bound account device and epoch for server-allocated rooms, without proposing a room or participant list",async()=>{
    const send=vi.fn(async(_url:URL,_init:RequestInit)=>Response.json(active));vi.stubGlobal("fetch",send);
    await boundConversationStatus(bound);
    await activateBoundConversation({...bound,epoch:1});
    const [[first,one],[second,two]]=send.mock.calls;
    expect(first.pathname).toBe("/api/secure-messages/conversations/status");
    expect(second.pathname).toBe("/api/secure-messages/conversations/activate");
    expect(JSON.parse(String(one.body))).toEqual(bound);
    expect(JSON.parse(String(two.body))).toEqual({...bound,epoch:1});
  });
  it("requests a distinct restart action with explicit generation confirmation",async()=>{
    const send=vi.fn(async(_url:URL,_init:RequestInit)=>Response.json({...pending,epoch:2,plaintextClosed:true,consentCount:0,consented:false}));vi.stubGlobal("fetch",send);
    const result=await restartBoundConversation({...bound,epoch:1});
    const [[url,options]]=send.mock.calls;
    expect(url.pathname).toBe("/api/secure-messages/conversations/restart");
    expect(JSON.parse(String(options.body))).toEqual({...bound,epoch:1,confirm:"restart_secure_conversation"});
    expect(result.epoch).toBe(2);expect(mappedRoomFromStatus(result,self)).toBeNull();
  });
  it("distinguishes known step-up requirements without exposing arbitrary error details",async()=>{
    const send=vi.fn().mockResolvedValueOnce(Response.json({error:"step_up_required"},{status:403}))
      .mockResolvedValueOnce(Response.json({error:"other failure"},{status:403}));
    vi.stubGlobal("fetch",send);
    await expect(activateBoundConversation({...bound,epoch:1})).rejects.toThrow("step_up_required");
    await expect(activateBoundConversation({...bound,epoch:1})).rejects.toThrow("signin-failed");
  });
  it("does not send credentials to an external configured origin",async()=>{
    server.mockReturnValue("https://elsewhere.test");
    const send=vi.fn();vi.stubGlobal("fetch",send);
    await expect(boundConversationStatus(bound)).rejects.toThrow("unavailable");
    expect(send).not.toHaveBeenCalled();
  });
});
