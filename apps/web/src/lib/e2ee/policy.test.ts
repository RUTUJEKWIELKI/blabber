import {describe,it,expect} from "vitest";
import {validatedPair,validatedRoster,immutableRoster,makeGroupRoom,sealedGroupPowers,validDevicePermit,normalizedHomeserver,deliveryScope,ciphertextOnly,PAIR_KEY,GROUP_KEY,MEGOLM,CONVERSATION_GENERATION_KEY,scopedRoster,validatedScopedRoster,sameRoomScope,type StateRecord} from "./policy";
const self="@a:example.test",peer="@b:example.test",foreign="@c:example.test",roomId="!example:example.test";
const item=(type:string,content:Record<string,unknown>,state_key=""):StateRecord=>({type,state_key,content});
const pair=()=>[item("m.room.create",{[PAIR_KEY]:[self,peer],"m.federate":false}),item("m.room.encryption",{algorithm:MEGOLM}),item("m.room.history_visibility",{history_visibility:"joined"}),item("m.room.join_rules",{join_rule:"invite"}),item("m.room.guest_access",{guest_access:"forbidden"}),item("m.room.member",{membership:"join"},self),item("m.room.member",{membership:"join"},peer)];
describe("private Matrix pilot policy",()=>{
 it("binds two joined local users to an immutable room creation event",()=>expect(validatedPair(pair(),self)).toBe(peer));
 it.each([["join"],["invite"],["leave"],["ban"],["knock"]])("refuses a third member even with %s membership",(membership)=>expect(()=>validatedPair([...pair(),item("m.room.member",{membership},foreign)],self)).toThrow("unsupported-room"));
 it.each(["m.room.encryption","m.room.create","m.room.join_rules","m.room.history_visibility","m.room.guest_access"])("does not infer missing %s security state",type=>expect(()=>validatedPair(pair().filter(e=>e.type!==type),self)).toThrow("unsupported-room"));
 it("never sends to a pending invite",()=>{const p=pair();p[p.length-1]=item("m.room.member",{membership:"invite"},peer);expect(()=>validatedPair(p,self)).toThrow();});
 it.each(["http://matrix.example.test","https://u:pw@matrix.example.test","https://matrix.example.test/?a=b","https://matrix.example.test/f"])("rejects unsafe homeserver configuration",s=>expect(()=>normalizedHomeserver(s)).toThrow());
 const put=(o:object)=>({method:"PUT",body:JSON.stringify(o)});
 const room=(ev:string)=>new URL("https://matrix.example.test/_matrix/client/v3/rooms/"+encodeURIComponent(roomId)+"/send/"+ev+"/txn");
 it("never permits a plaintext SDK room-send request",()=>expect(()=>ciphertextOnly(room("m.room.message"),put({body:"private"}))).toThrow());
 it.each(["POST","PATCH","GET"])("rejects a room send with unsupported %s verb",method=>expect(()=>ciphertextOnly(room("m.room.encrypted"),{method})).toThrow());
 it.each(["v4","unstable"])("rejects an unsupported %s room-send API version",version=>expect(()=>ciphertextOnly(new URL(room("m.room.message").href.replace("/v3/","/"+version+"/")),put({body:"private"}))).toThrow());
 it("rejects a room send with a missing transaction id",()=>expect(()=>ciphertextOnly(new URL(room("m.room.message").href.replace("/txn","")),put({body:"private"}))).toThrow());
 it("rejects cleartext fields inside an encrypted envelope",()=>expect(()=>ciphertextOnly(room("m.room.encrypted"),put({algorithm:MEGOLM,ciphertext:"ct",session_id:"s",body:"private"}))).toThrow());
 it("accepts only a well formed room cipher envelope",()=>expect(()=>ciphertextOnly(room("m.room.encrypted"),put({algorithm:MEGOLM,ciphertext:"ct",session_id:"s"}))).not.toThrow());
 const dest=new URL("https://matrix.example.test/_matrix/client/v3/sendToDevice/m.room.encrypted/txn");
 const permit=validDevicePermit(roomId,self,[self,peer],new Map([[peer,new Set(["approved"])],[self,new Set(["mine"])]]));
 it("rejects a recipient arriving between preflight and key distribution",()=>expect(()=>deliveryScope(dest,put({messages:{[foreign]:{x:{}}}}),self,permit)).toThrow());
 it("rejects an added device or wildcard",()=>{for(const other of ["another","*"])expect(()=>deliveryScope(dest,put({messages:{[peer]:{[other]:{}}}}),self,permit)).toThrow()});
 it("never sends room keys to other accounts outside explicit send",()=>expect(()=>deliveryScope(dest,put({messages:{[peer]:{approved:{}}}}),self)).toThrow());
 it.each(["m.room_key","m.forwarded_room_key","m.secret.send"])("never transports unwrapped %s directly", type => {
   expect(()=>deliveryScope(new URL(dest.href.replace("m.room.encrypted",type)),put({messages:{}}),self,permit)).toThrow("unverified");
 });
 it("does not mistake to-device verification control events for unwrapped keys", () => {
   expect(()=>deliveryScope(new URL(dest.href.replace("m.room.encrypted","m.key.verification.start")),put({messages:{}}),self)).not.toThrow();
 });
 it("requires the known canonical encrypted to-device transport", () => {
   const send=put({messages:{[peer]:{approved:{}}}});
   for (const uri of [dest.href.replace("/v3/","/unstable/"),dest.href.replace("m.room.encrypted","m%2Eroom%2Eencrypted"),dest.href.replace("/txn","")]) {
     expect(()=>deliveryScope(new URL(uri),send,self,permit)).toThrow("unverified");
   }
   expect(()=>deliveryScope(dest,{...send,method:"POST"},self,permit)).toThrow("unverified");
 });
 it("allows explicit verified device ids",()=>expect(()=>deliveryScope(dest,put({messages:{[peer]:{approved:{}}}}),self,permit)).not.toThrow());
 it("cannot send encrypted content outside an active room",()=>expect(()=>deliveryScope(room("m.room.encrypted"),put({}),self)).toThrow());
});

const third = "@c:example.test", outsider = "@d:example.test", members = [self, peer, third];
function group(): StateRecord[] {
  return [
    ...pair().filter(e => e.type !== "m.room.create"),
    item("m.room.create", {room_version: "11", "m.federate": false, [GROUP_KEY]: members}),
    item("m.room.member", {membership: "join"}, third),
    item("m.room.power_levels", sealedGroupPowers()),
  ];
}
const replace = (state: StateRecord[], type: string, value: Record<string, unknown>, key = "") =>
  state.map(e => e.type === type && e.state_key === key ? item(type, value, key) : e);

describe("immutable group generations", () => {
  it("pins creation to a private, same-homeserver v11 room, without a public group title", () => {
    const opts = makeGroupRoom(self, [third, peer]);
    expect(opts).toMatchObject({room_version:"11", visibility:"private", preset:"private_chat", is_direct:false,
      invite:[peer,third], creation_content:{"m.federate":false,[GROUP_KEY]:members}});
    expect(opts.power_level_content_override).toMatchObject({users:{[self]:100},invite:100,events_default:100});
    expect(opts).not.toHaveProperty("name");
    expect(opts.initial_state).toEqual(expect.arrayContaining([
      item("m.room.encryption",{algorithm:MEGOLM}), item("m.room.history_visibility",{history_visibility:"joined"}),
      item("m.room.join_rules",{join_rule:"invite"}), item("m.room.guest_access",{guest_access:"forbidden"}),
    ]));
    expect(validatedRoster(group(), self, [third,self,peer])).toEqual(members);
    expect(() => validatedPair(group(), self)).toThrow("unsupported-room");
  });
  it("keeps local v1 pairs compatible without treating an existing pair as a group", () => {
    expect(immutableRoster(self, { "m.federate":false, [PAIR_KEY]:[peer,self] })).toEqual([self,peer]);
    expect(validatedRoster(pair(),self)).toEqual([self,peer]);
    expect(() => validatedRoster(group(), self, [self,peer])).toThrow("unsupported-room");
  });
  it("creates sealed, direct v11 rooms for new pairs; a two-person roster cannot skip the seal", () => {
    const input=makeGroupRoom(self,[peer]);
    expect(input).toMatchObject({room_version:"11",is_direct:true,invite:[peer],creation_content:{[GROUP_KEY]:[self,peer]}});
    const states=replace(group().filter(e=>e.state_key!==third),"m.room.create",{
      room_version:"11","m.federate":false,[GROUP_KEY]:[self,peer]});
    expect(validatedRoster(states,self)).toEqual([self,peer]);
    expect(()=>validatedRoster(states.filter(e=>e.type!=="m.room.power_levels"),self)).toThrow("unsupported-room");
    expect(validatedPair(states,self)).toEqual(peer);
  });
  it("bounds and validates all roster ids", () => {
    const eight=[self,peer,...Array.from({length:6},(_,n)=>`@p${n}:example.test`)];
    expect(makeGroupRoom(self,eight.slice(1)).invite).toHaveLength(7);
    for(const ids of [[self], [self,peer,peer], [peer,third,outsider], [self,peer,"@z:remote.test"],
      [...eight,outsider], [self,peer,null], [self,peer,"@bad id:example.test"], new Array(3)]) {
      expect(immutableRoster(self, {room_version:"11","m.federate":false,[GROUP_KEY]:ids})).toBeUndefined();
    }
    expect(()=>makeGroupRoom(self,[])).toThrow("invalid");
    expect(()=>makeGroupRoom(self,[self,peer])).toThrow("invalid");
  });
  it("rejects ambiguous/unknown versions, federation, space types and successor rooms", () => {
    const creation={room_version:"11","m.federate":false,[GROUP_KEY]:members};
    for (const extra of [{[PAIR_KEY]:[self,peer]}, {room_version:"12"}, {room_version:undefined},
      {"m.federate":true}, {"m.federate":undefined}, {type:"m.space"}, {predecessor:{} }]) {
      expect(immutableRoster(self,{...creation,...extra})).toBeUndefined();
    }
  });
  it("requires a permanently sealed room before enabling a send and requires an entirely new room to change roster", () => {
    const state=group();
    expect(()=>validatedRoster(state.filter(e=>e.type!=="m.room.power_levels"),self)).toThrow();
    const p=sealedGroupPowers();
    for (const changed of [{users:{[self]:100}}, {users_default:100}, {invite:0}, {state_default:0},
      {events_default:0}, {events:{"m.room.encrypted":0,"m.room.power_levels":0}},
      {events:{"m.room.encrypted":0,"m.room.message":0}}, {users:[]}, {users:null}, {unknown:1}]) {
      expect(()=>validatedRoster(replace(state,"m.room.power_levels",{...p,...changed}),self)).toThrow("unsupported-room");
    }
    expect(()=>validatedRoster([...state,item("m.room.third_party_invite",{},"ticket")],self)).toThrow();
    expect(()=>validatedRoster([...state,item("m.room.tombstone",{})],self)).toThrow();
    expect(()=>validatedRoster(state,self,[self,peer,outsider])).toThrow();
  });
  it.each(["invite","knock","leave","ban","forget"])("rejects a pending or lost membership (%s), even after a previous trusted check", membership => {
    expect(validatedRoster(group(),self)).toEqual(members);
    expect(()=>validatedRoster(replace(group(),"m.room.member",{membership},third),self,members)).toThrow();
    expect(()=>validatedRoster([...group(),item("m.room.member",{membership},outsider)],self)).toThrow();
  });
  it("rejects duplicate/missing member or room state rather than relying on its ordering", () => {
    const s=group();
    expect(()=>validatedRoster(s.filter(e=>e.state_key!==third),self)).toThrow();
    expect(()=>validatedRoster([...s,item("m.room.member",{membership:"join"},peer)],self)).toThrow();
    expect(()=>validatedRoster([...s.filter(e=>e.state_key!==third),item("m.room.member",{membership:"join"},peer)],self)).toThrow();
    expect(()=>validatedRoster([...s,item("m.room.power_levels",sealedGroupPowers())],self)).toThrow();
  });
  it("covers every participant's verified devices without allowing unapproved or subsequently changed IDs", () => {
    const allowed = new Map(members.map(uid=>[uid,new Set(["known"])]));
    expect(()=>validDevicePermit(roomId,self,members,new Map([[self,new Set(["known"])]]))).toThrow("unverified");
    for (const bad of [new Set<string>(),new Set(["*"]),new Set([""])]) {
      expect(()=>validDevicePermit(roomId,self,members,new Map(allowed).set(third,bad))).toThrow("unverified");
    }
    expect(()=>validDevicePermit(roomId,self,members,new Map(allowed).set(outsider,new Set(["x"])))).toThrow("unverified");
    const permit=validDevicePermit(roomId,self,members,allowed);
    allowed.get(third)!.add("new"); // immutable snapshot, not mutable SDK cache
    const toDevice = new URL("https://example.test/_matrix/client/v3/sendToDevice/m.room.encrypted/txn");
    const put=(uid:string,did:string)=>({method:"PUT",body:JSON.stringify({messages:{[uid]:{[did]:{}}}})});
    expect(()=>deliveryScope(toDevice,put(third,"known"),self,permit)).not.toThrow();
    expect(()=>deliveryScope(toDevice,put(third,"new"),self,permit)).toThrow("unverified");
    expect(()=>deliveryScope(toDevice,put(outsider,"known"),self,permit)).toThrow("unverified");
    expect(()=>deliveryScope(toDevice,put(self,"*"),self)).toThrow("unverified");
  });
});

describe("broker-mapped conversation continuation", () => {
  const ref = "A".repeat(43), nextRef = "B".repeat(43);
  const scope = {roomId,generationRef:ref,roster:[peer,third,self]};
  const mappedState = replace(group(),"m.room.create",{room_version:"11","m.federate":false,[GROUP_KEY]:members,[CONVERSATION_GENERATION_KEY]:ref});

  it("recognizes the exact broker-authorized room, immutable generation and full roster",()=>{
    expect(validatedScopedRoster(mappedState,self,roomId,scope)).toEqual(members);
  });
  it("keeps standalone supported rooms distinct from a mapped continuation",()=>{
    expect(validatedScopedRoster(group(),self,roomId,undefined)).toEqual(members);
    expect(()=>validatedScopedRoster(mappedState,self,roomId,undefined)).toThrow("unsupported-room");
    expect(()=>validatedScopedRoster(group(),self,roomId,scope)).toThrow("unsupported-room");
  });
  it("does not present a writable room before the broker has activated one",()=>{
    expect(()=>validatedScopedRoster(mappedState,self,roomId,null)).toThrow("unsupported-room");
    expect(()=>validatedScopedRoster(group(),self,roomId,null)).toThrow("unsupported-room");
  });
  it("requires a fresh room and generation when the roster has changed",()=>{
    const replacement = "!replacement:example.test";
    const next = {roomId:replacement,generationRef:nextRef,roster:[self,peer]};
    const newState=replace(group().filter(e=>e.state_key!==third),"m.room.create",{room_version:"11","m.federate":false,[GROUP_KEY]:[self,peer],[CONVERSATION_GENERATION_KEY]:nextRef});
    expect(()=>validatedScopedRoster(mappedState,self,roomId,next)).toThrow("unsupported-room");
    expect(validatedScopedRoster(newState,self,replacement,next)).toEqual([self,peer]);
    expect(sameRoomScope(scope,next)).toBe(false);
    expect(sameRoomScope(scope,{...scope,roster:[...scope.roster].reverse()})).toBe(true);
  });
  it("still waits for recipients to accept invitations to the authorized room",()=>{
    const invitation=replace(mappedState,"m.room.member",{membership:"invite"},third);
    const creation=invitation.find(e=>e.type==="m.room.create")!.content;
    expect(scopedRoster(self,roomId,creation,scope)).toEqual(members);
    expect(()=>validatedScopedRoster(invitation,self,roomId,scope)).toThrow("unsupported-room");
  });
});
