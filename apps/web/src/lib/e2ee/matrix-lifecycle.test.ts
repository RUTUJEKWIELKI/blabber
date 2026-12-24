import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ createClient: vi.fn(), connectBound: vi.fn(), recoveryClose: vi.fn(), boundStatus:vi.fn() }));
vi.mock("matrix-js-sdk", async (importOriginal) => ({...await importOriginal<typeof import("matrix-js-sdk")>(), createClient: fixture.createClient}));
vi.mock("./bound-session", async (importOriginal) => ({...await importOriginal<typeof import("./bound-session")>(), connectBound: fixture.connectBound, checkBound:async()=>undefined}));
vi.mock("./recovery", () => ({makeRecovery: () => ({close: fixture.recoveryClose, guard: vi.fn(), cryptoCallbacks: {}, status:async()=>({ready:true,confirmed:true})})}));

vi.mock("./conversation-status",async importOriginal=>({...await importOriginal<typeof import("./conversation-status")>(),boundConversationStatus:fixture.boundStatus}));
import { openSecureChat } from "./matrix";
import { CONVERSATION_GENERATION_KEY,GROUP_KEY } from "./policy";

// These lifecycle tests exercise local SDK adapter control flow, not networking.
// A mock mistakenly reaching transport must fail locally without a real request.
beforeEach(()=>vi.stubGlobal("fetch",vi.fn(async()=>{throw new Error("no-network-in-unit-test");})));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});
describe("secure client initialization lifecycle", () => {
  it("retains the single-writer lock until an aborted SDK initialization has actually stopped", async () => {
    let acquired = false;
    let unlock!: () => void;
    const locked = new Promise<void>(resolve => { unlock = resolve; });
    const locks = {request: async (_name: string, _options: unknown, callback: (lock: object|null) => Promise<void>) => {
      if (acquired) return callback(null);
      acquired = true;
      try { await callback({}); } finally { acquired = false; unlock(); }
    }};
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("indexedDB", {});
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("navigator", {...navigator, locks});
    const init = Promise.withResolvers<void>();
    const client = {
      initRustCrypto: vi.fn(() => init.promise), stopClient: vi.fn(), removeAllListeners: vi.fn(),
      http:{abort:vi.fn()}, setAccessToken:vi.fn(), getCrypto:vi.fn(),
    };
    fixture.createClient.mockReturnValue(client);
    fixture.connectBound.mockResolvedValue({
      userId:"@fixture:local.test",deviceId:"INC_12345678-1234-4234-8234-123456789abc",
      deviceBinding:"b".repeat(43),accessToken:"fixture-token",homeserverOrigin:"https://local.test",
    });
    const controller = new AbortController();
    const onClosed = vi.fn();
    const opening = openSecureChat({homeserverUrl:"https://local.test",incommonUserId:"fixture-owner",bound:true,signal:controller.signal,onClosed});
    // Attach the rejection observer before triggering cancellation.
    const rejected = expect(opening).rejects.toThrow("unavailable");
    await vi.waitFor(() => expect(client.initRustCrypto).toHaveBeenCalledOnce());
    controller.abort();
    expect(acquired).toBe(true);
    expect(client.http.abort).toHaveBeenCalled();
    expect(client.setAccessToken).toHaveBeenCalledWith("");
    await expect(openSecureChat({homeserverUrl:"https://local.test",incommonUserId:"fixture-owner",bound:true})).rejects.toThrow("device-busy");
    init.resolve();
    await rejected;
    await locked;
    expect(client.stopClient).toHaveBeenCalledOnce();
    expect(client.getCrypto).not.toHaveBeenCalled();
    expect(acquired).toBe(false);
    expect(onClosed).not.toHaveBeenCalled();
  });
  it("does not initialize the SDK or keep late credentials when enrollment resolves after cancellation", async () => {
    let acquired = false;
    const locks = {request: async (_name: string, _options: unknown, callback: (lock: object|null) => Promise<void>) => {
      if (acquired) return callback(null);
      acquired = true;
      try { await callback({}); } finally { acquired = false; }
    }};
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("indexedDB", {});
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("navigator", {...navigator, locks});
    const enrollment = Promise.withResolvers<{
      userId:string;deviceId:string;deviceBinding:string;accessToken:string;homeserverOrigin:string;
    }>();
    fixture.connectBound.mockReturnValue(enrollment.promise);
    const controller = new AbortController();
    const opening = openSecureChat({homeserverUrl:"https://local.test",incommonUserId:"fixture-owner",bound:true,signal:controller.signal});
    const rejected = expect(opening).rejects.toThrow("unavailable");
    await vi.waitFor(() => expect(fixture.connectBound).toHaveBeenCalledOnce());
    controller.abort();
    const late = {userId:"@fixture:local.test",deviceId:"INC_12345678-1234-4234-8234-123456789abc",deviceBinding:"b".repeat(43),accessToken:"fixture-token",homeserverOrigin:"https://local.test"};
    enrollment.resolve(late);
    await rejected;
    await vi.waitFor(() => expect(acquired).toBe(false));
    expect(fixture.createClient).not.toHaveBeenCalled();
    expect(late.accessToken).toBe("");
    expect(localStorage.length).toBe(0);
  });

});

describe("managed conversation lifecycle (SDK adapter contract only)",()=>{
  it("only lists the active mapped continuation and removes it when status is invalidated",async()=>{
    vi.stubGlobal("isSecureContext",true);
    vi.stubGlobal("indexedDB",{});
    vi.stubGlobal("crypto",webcrypto);
    vi.stubGlobal("navigator",{...navigator,locks:{request:async(_name:string,_options:unknown,callback:(lock:object)=>Promise<void>)=>callback({})}});
    const self="@fixture:local.test",peer="@other:local.test",roomId="!current:local.test",generationRef="A".repeat(43);
    const ordinary={room_version:"11","m.federate":false,[GROUP_KEY]:[self,peer]};
    const room=(id:string,content:Record<string,unknown>)=>({roomId:id,getMyMembership:()=>"join",currentState:{getStateEvents:()=>({getContent:()=>content})}});
    const rooms=[
      room(roomId,{...ordinary,[CONVERSATION_GENERATION_KEY]:generationRef}),
      room("!archive:local.test",{...ordinary,[CONVERSATION_GENERATION_KEY]:"B".repeat(43)}),
      room("!pilot:local.test",ordinary),
    ];
    const api={setDeviceIsolationMode:vi.fn(),getOwnDeviceKeys:async()=>({ed25519:"fixture-fingerprint"})};
    const client={
      initRustCrypto:vi.fn(),stopClient:vi.fn(),removeAllListeners:vi.fn(),http:{abort:vi.fn()},setAccessToken:vi.fn(),
      getCrypto:()=>api,on:vi.fn(),startClient:vi.fn(),getSyncState:()=>"PREPARED",
      downloadKeysForUsers:async()=>({master_keys:{[self]:{}},device_keys:{[self]:{}},failures:{}}),
      getRooms:()=>rooms,getRoom:(id:string)=>rooms.find(r=>r.roomId===id),
      createRoom:vi.fn(),sendTextMessage:vi.fn(),
    };
    fixture.createClient.mockReturnValue(client);
    fixture.connectBound.mockImplementation(async()=>({userId:self,deviceId:"INC_12345678-1234-4234-8234-123456789abc",deviceBinding:"A".repeat(43),accessToken:"fixture-token",homeserverOrigin:"https://local.test"}));
    const conversationId="fixture-conversation";
    fixture.boundStatus.mockResolvedValue({conversationId,epoch:1,state:"active",plaintextClosed:true,memberCount:2,
      consentCount:2,consented:true,roomId,generationRef,mxids:[self,peer]});
    const options={homeserverUrl:"https://local.test",incommonUserId:"fixture-owner",bound:true as const};
    const mapped=await openSecureChat({...options,mappedConversationId:conversationId});
    try{
      expect(mapped.rooms().map(r=>r.id)).toEqual([roomId]);
      const calls=fixture.boundStatus.mock.calls.length;
      const snapshot=mapped.mappedConversationStatus!();
      expect(snapshot?.state).toBe("active");
      snapshot?.mxids?.pop(); // UI copies cannot modify the authoritative room scope.
      expect(mapped.mappedConversationStatus!()?.mxids).toEqual([self,peer]);
      expect(mapped.rooms().map(r=>r.id)).toEqual([roomId]);
      expect(fixture.boundStatus).toHaveBeenCalledTimes(calls);
      expect(fixture.boundStatus).toHaveBeenCalledWith({conversationId,expectedOwnerId:options.incommonUserId,deviceBinding:"A".repeat(43)},expect.any(AbortSignal));
      await expect(mapped.createRoom(peer)).rejects.toThrow("unsupported-room");
      expect(client.createRoom).not.toHaveBeenCalled();
      fixture.boundStatus.mockResolvedValue({conversationId,epoch:2,state:"invalidated",plaintextClosed:true,memberCount:2,consentCount:0,consented:false,roomId:null,generationRef:null});
      await mapped.refreshMappedConversation!();
      expect(mapped.rooms()).toEqual([]);
      expect(mapped.mappedConversationStatus!()?.state).toBe("invalidated");
      await expect(mapped.sendText(roomId,"fixture text")).rejects.toThrow("unsupported-room");
      expect(client.sendTextMessage).not.toHaveBeenCalled();
    } finally {await mapped.close();}
    const standalone=await openSecureChat(options);
    try {expect(standalone.rooms().map(r=>r.id)).toEqual(["!pilot:local.test"]);}
    finally {await standalone.close();}
  });
});
