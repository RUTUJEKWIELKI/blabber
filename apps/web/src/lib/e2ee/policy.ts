import { Preset, Visibility } from "matrix-js-sdk/lib/@types/partials.js";
import type { ICreateRoomOpts } from "matrix-js-sdk/lib/@types/requests.js";

/** Only rooms created for this client are supported. These checks do not implement encryption. */
export const PAIR_KEY = "rocks.incommon.private_pair.v1";
export const GROUP_KEY = "rocks.incommon.private_group.v1";
export const CONVERSATION_GENERATION_KEY = "rocks.incommon.conversation_generation.v1";
export const GENERATION_REF = /^[A-Za-z0-9_-]{43}$/;
export interface MappedRoom { roomId:string; generationRef:string; roster:readonly string[] }
/** Undefined is the standalone inbox, null means a mapped inbox currently has no authorized active generation. */
export type RoomScope = MappedRoom|null|undefined;
export const MAX_GROUP_SIZE = 8;
export const MEGOLM = "m.megolm.v1.aes-sha2";
export const MXID = /^@[a-z0-9._=+\/-]+:[a-z0-9.-]+(?::[0-9]+)?$/;
export type Failure = "unavailable" | "invalid" | "unverified" | "device-busy" | "network" | "verification" | "unsupported-room" | "signin-failed";
export function fail(code: Failure): never { throw new Error(code); }
function localRoster(self: string, value: unknown, min: number, max: number): string[] | undefined {
  if (!Array.isArray(value) || value.length < min || value.length > max) return;
  const ids = [...value]; // holes are invalid, not missing participants
  if (!ids.every((id): id is string => typeof id === "string" && id.length <= 255 && MXID.test(id))) return;
  if (!ids.includes(self) || new Set(ids).size !== ids.length) return;
  const server = self.slice(self.indexOf(":"));
  if (!ids.every(id => id.slice(id.indexOf(":")) === server)) return;
  return ids.sort();
}
export function peerOf(self: string, value: unknown): string | undefined {
  return localRoster(self, value, 2, 2)?.find(id => id !== self);
}
/** The immutable creation record, not display names, m.direct, or the current member list, identifies participants. */
export function immutableRoster(self: string, creation?: Record<string, unknown> | null): string[] | undefined {
  if (!creation || creation["m.federate"] !== false) return;
  const pair = Object.hasOwn(creation, PAIR_KEY), group = Object.hasOwn(creation, GROUP_KEY);
  if (pair === group) return;
  if (pair) return localRoster(self, creation[PAIR_KEY], 2, 2);
  // v12 has privileged creators. The unprivileged, sealed v11 room described below is intentional.
  if (creation.room_version !== "11" || Object.hasOwn(creation, "type") || Object.hasOwn(creation, "predecessor")) return;
  return localRoster(self, creation[GROUP_KEY], 2, MAX_GROUP_SIZE);
}
/** This exact state permanently removes every user's ability to invite, change security state, or send unencrypted messages. */
export function sealedGroupPowers() {
  return {
    users: {} as Record<string, number>, users_default: 0, events: { "m.room.encrypted": 0 },
    events_default: 100, state_default: 100, invite: 100, kick: 100, ban: 100, redact: 100,
    notifications: { room: 100 },
  };
}
/** Apply sealedGroupPowers() as m.room.power_levels immediately after the initial invites finish. Never send before then. */
export function makeGroupRoom(self: string, peers: readonly string[]): ICreateRoomOpts {
  const members = localRoster(self, [self, ...peers], 2, MAX_GROUP_SIZE);
  if (!members) return fail("invalid");
  return {
    visibility: Visibility.Private, preset: Preset.PrivateChat, room_version: "11", is_direct: members.length === 2,
    creation_content: { "m.federate": false, [GROUP_KEY]: members },
    invite: members.filter(id => id !== self),
    // createRoom sends membership invitations after the initial state, so the creator must briefly be able to invite.
    power_level_content_override: { ...sealedGroupPowers(), users: { [self]: 100 } },
    initial_state: [
      { type: "m.room.join_rules", state_key: "", content: { join_rule: "invite" } },
      { type: "m.room.encryption", state_key: "", content: { algorithm: MEGOLM } },
      { type: "m.room.history_visibility", state_key: "", content: { history_visibility: "joined" } },
      { type: "m.room.guest_access", state_key: "", content: { guest_access: "forbidden" } },
    ],
  };
}
export function normalizedHomeserver(value: string) {
  let u: URL;
  try { u = new URL(value); } catch { return fail("invalid"); }
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/" ||
      (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))) fail("invalid");
  return u.origin;
}
export interface StateRecord { type: string; state_key?: string; content: Record<string, unknown> }
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function sealed(powers: Record<string, unknown> | undefined): boolean {
  const wanted = sealedGroupPowers();
  if (!powers || Object.keys(powers).length !== Object.keys(wanted).length) return false;
  return Object.entries(wanted).every(([key, target]) => {
    const actual = powers[key];
    if (!record(target)) return actual === target;
    return record(actual) && Object.keys(actual).length === Object.keys(target).length &&
      Object.entries(target).every(([k, v]) => Object.hasOwn(actual, k) && actual[k] === v);
  });
}
function sameRoster(a: readonly string[], b: readonly string[]): boolean {
  const sorted = [...b].sort();
  return a.length === sorted.length && a.every((value, i) => value === sorted[i]);
}
/** Mapped rooms are never accepted by the standalone directory. The current mapped
 * inbox recognizes only the exact broker-authorized room, generation and roster. */
export function scopedRoster(self:string,roomId:string,creation:Record<string,unknown>|null|undefined,scope:RoomScope):string[]|undefined {
  const members=immutableRoster(self,creation);
  if(!creation||!members||scope===null)return;
  const hasGeneration=Object.hasOwn(creation,CONVERSATION_GENERATION_KEY);
  if(scope===undefined)return hasGeneration?undefined:members;
  if(!hasGeneration || !Object.hasOwn(creation,GROUP_KEY) ||
      !GENERATION_REF.test(scope.generationRef) || roomId!==scope.roomId ||
      creation[CONVERSATION_GENERATION_KEY]!==scope.generationRef || !sameRoster(members,scope.roster))return;
  return members;
}
export function sameRoomScope(a:RoomScope,b:RoomScope):boolean {
  if(a===b)return true;
  return !!a && !!b && a.roomId===b.roomId && a.generationRef===b.generationRef &&
    sameRoster([...a.roster].sort(),b.roster);
}
/** Compare scoped immutable room metadata before trusting full joined-room state. */
export function validatedScopedRoster(state:StateRecord[],self:string,roomId:string,scope:RoomScope,expected?:readonly string[]):string[] {
  const creation=state.find(event=>event.type==="m.room.create"&&event.state_key==="")?.content;
  const roster=scopedRoster(self,roomId,creation,scope);
  if(!roster)return fail("unsupported-room");
  return validatedRoster(state,self,expected??roster);
}
/** Authoritative state and current sync state must both pass, for the same roster, before every send. */
export function validatedRoster(state: StateRecord[], self: string, expected?: readonly string[]): string[] {
  const singleton = (type: string) => {
    const events = state.filter(e => e.type === type && e.state_key === "");
    if (events.length > 1 || (events.length && !record(events[0].content))) fail("unsupported-room");
    return events[0]?.content;
  };
  const creation = singleton("m.room.create");
  const roster = immutableRoster(self, creation);
  if (!roster || (expected && !sameRoster(roster, expected)) ||
      singleton("m.room.encryption")?.algorithm !== MEGOLM ||
      singleton("m.room.history_visibility")?.history_visibility !== "joined" ||
      singleton("m.room.join_rules")?.join_rule !== "invite" ||
      singleton("m.room.guest_access")?.guest_access !== "forbidden" || singleton("m.room.tombstone")) fail("unsupported-room");
  if (creation && Object.hasOwn(creation, GROUP_KEY) && (!sealed(singleton("m.room.power_levels")) || state.some(e => e.type === "m.room.third_party_invite"))) fail("unsupported-room");
  const joined = state.filter(e => e.type === "m.room.member");
  if (joined.length !== roster.length ||
      joined.some(e => !e.state_key || !roster.includes(e.state_key) || !record(e.content) || e.content.membership !== "join") ||
      new Set(joined.map(e => e.state_key)).size !== roster.length) fail("unsupported-room");
  return roster;
}
export function validatedPair(state: StateRecord[], self: string, expectPeer?: string) {
  const roster = validatedRoster(state, self, expectPeer ? [self, expectPeer] : undefined);
  if (roster.length !== 2) return fail("unsupported-room");
  return roster.find(id => id !== self)!;
}
export function ciphertextOnly(url: URL, init?: RequestInit): void {
  // Detect even an encoded or future room-send route before considering supported verb/version.
  let decoded:string;
  try {decoded=decodeURIComponent(url.pathname);}catch{return fail("invalid")}
  if(!/\/rooms\/[^/]+\/send(?:\/|$)/.test(decoded))return;
  const route=/^\/_matrix\/client\/(?:v3|r0)\/rooms\/[^/]+\/send\/m\.room\.encrypted\/[^/]+$/.test(url.pathname);
  if(!route || (init?.method??"GET").toUpperCase()!=="PUT" || typeof init?.body!=="string")fail("unsupported-room");
  let obj: Record<string, unknown>;
  try { obj = JSON.parse(init.body); } catch { return fail("invalid"); }
  if (obj?.algorithm !== MEGOLM || typeof obj.session_id !== "string" || !obj.session_id || typeof obj.ciphertext !== "string" || !obj.ciphertext ||
      ("sender_key" in obj && typeof obj.sender_key !== "string") || ("device_id" in obj && typeof obj.device_id !== "string") ||
      Object.keys(obj).some(k => !["algorithm","ciphertext","session_id","sender_key","device_id"].includes(k))) fail("unsupported-room");
}

export interface SendPermit {
  roomId: string;
  roster: readonly string[];
  allowed: ReadonlyMap<string, ReadonlySet<string>>;
}
/** Takes a snapshot only after the SDK has verified every current cross-signed identity and device. */
export function validDevicePermit(roomId: string, self: string, roster: readonly string[], allowed: ReadonlyMap<string, ReadonlySet<string>>): SendPermit {
  const ids = localRoster(self, roster, 2, MAX_GROUP_SIZE);
  if (!roomId || !ids || ids.length !== allowed.size) return fail("unverified");
  const result = new Map<string, ReadonlySet<string>>();
  for (const id of ids) {
    const devices = allowed.get(id);
    if (!devices?.size || devices.has("*") || devices.has("")) {
      return fail("unverified");
    }
    result.set(id, new Set(devices));
  }
  return {roomId, roster: Object.freeze(ids), allowed: result};
}
/** Outbound key distribution must match the verified devices of this send, not a mutable room-wide list. */
export function deliveryScope(url:URL, init:RequestInit|undefined, self:string, permit?:SendPermit) {
  const method=(init?.method??"GET").toUpperCase();
  const room=/^\/_matrix\/client\/(?:v3|r0)\/rooms\/([^/]+)\/send\//.exec(url.pathname);
  if(room && (method!=="PUT" || !permit || decodeURIComponent(room[1])!==permit.roomId))fail("unsupported-room");
  let path:string;
  try {path=decodeURIComponent(url.pathname);}catch{return fail("invalid")}
  const td=/\/sendToDevice\/([^/]+)(?:\/|$)/.exec(path);
  if(!td)return;
  // SAS requests/acceptance and withheld notices are distinct control events. Actual room keys and
  // cross-signing secrets must never use their clear event types on the to-device HTTP transport.
  if(["m.room_key","m.forwarded_room_key","m.secret.send"].includes(td[1]))fail("unverified");
  if(td[1]!=="m.room.encrypted")return;
  if(method!=="PUT" || !/^\/_matrix\/client\/(?:v3|r0)\/sendToDevice\/m\.room\.encrypted\/[^/]+$/.test(url.pathname)) fail("unverified");
  if(typeof init?.body!=="string")fail("unverified");
  let messages:Record<string, Record<string,unknown>>;
  try {messages=JSON.parse(init.body).messages;}catch{return fail("invalid")}
  if(!record(messages))fail("invalid");
  for(const [uid,devices] of Object.entries(messages)) {
    // When not sending a room message the SDK can share cross-signing secrets with this user's
    // own devices following device verification. It must not share room keys with other accounts.
    if(!record(devices) || Object.hasOwn(devices, "*"))fail("unverified");
    if(!permit && uid===self)continue;
    const allowed=permit?.allowed.get(uid);
    if(!allowed || !permit?.roster.includes(uid) || Object.keys(devices).some(did=>!allowed.has(did)))fail("unverified");
  }
}
