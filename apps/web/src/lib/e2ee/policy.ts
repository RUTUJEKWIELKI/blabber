/** Pure, fail-closed checks for an explicitly separate two-person Matrix pilot. */
export const PAIR_KEY = "rocks.incommon.private_pair.v1";
export const MEGOLM = "m.megolm.v1.aes-sha2";
export const MXID = /^@[a-z0-9._=+\/-]+:[a-z0-9.-]+(?::[0-9]+)?$/;
export type Failure = "unavailable" | "invalid" | "unverified" | "device-busy" | "network" | "verification" | "unsupported-room" | "signin-failed";
export function fail(code: Failure): never { throw new Error(code); }
export function peerOf(mxid: string, value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(id => typeof id === "string" && MXID.test(id) && id.length <= 255) ||
      value[0] === value[1] || !value.includes(mxid)) return;
  const peer = value.find(id => id !== mxid) as string;
  return peer.slice(peer.indexOf(":")) === mxid.slice(mxid.indexOf(":")) ? peer : undefined;
}
export function normalizedHomeserver(value: string) {
  let u: URL;
  try { u = new URL(value); } catch { return fail("invalid"); }
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/" ||
      (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))) fail("invalid");
  return u.origin;
}
export interface StateRecord { type: string; state_key?: string; content: Record<string, unknown> }
export function validatedPair(state: StateRecord[], self: string, expectPeer?: string) {
  const item = (type: string) => state.find(e => e.type === type && e.state_key === "")?.content;
  const creation = item("m.room.create");
  const peer = peerOf(self, creation?.[PAIR_KEY]);
  if (!peer || (expectPeer && peer !== expectPeer) || creation?.["m.federate"] !== false ||
      item("m.room.encryption")?.algorithm !== MEGOLM || item("m.room.history_visibility")?.history_visibility !== "joined" ||
      item("m.room.join_rules")?.join_rule !== "invite" || item("m.room.guest_access")?.guest_access !== "forbidden" ||
      item("m.room.tombstone")) fail("unsupported-room");
  const members = state.filter(e => e.type === "m.room.member");
  if (members.some(e => ![self, peer].includes(e.state_key ?? "")) ||
      ![self, peer].every(id => members.some(e => e.state_key === id && e.content.membership === "join"))) fail("unsupported-room");
  return peer;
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
  if (obj?.algorithm !== MEGOLM || !obj.session_id || typeof obj.ciphertext !== "string" || !obj.ciphertext ||
      Object.keys(obj).some(k => !["algorithm","ciphertext","session_id","sender_key","device_id"].includes(k))) fail("unsupported-room");
}

export interface SendPermit {roomId:string; peer:string; allowed:Map<string,Set<string>>}
/** Outbound key distribution must match the verified devices of this send, not a mutable room-wide list. */
export function deliveryScope(url:URL, init:RequestInit|undefined, self:string, permit?:SendPermit) {
  if((init?.method??"GET").toUpperCase()!=="PUT")return;
  const room=/^\/_matrix\/client\/(?:v3|r0)\/rooms\/([^/]+)\/send\//.exec(url.pathname);
  if(room && (!permit || decodeURIComponent(room[1])!==permit.roomId))fail("unsupported-room");
  if(!/^\/_matrix\/client\/(?:v3|r0)\/sendToDevice\/m\.room\.encrypted\//.test(url.pathname))return;
  if(typeof init?.body!=="string")fail("unverified");
  let messages:Record<string, Record<string,unknown>>;
  try {messages=JSON.parse(init.body).messages;}catch{return fail("invalid")}
  if(!messages || typeof messages!=="object")fail("invalid");
  for(const [uid,devices] of Object.entries(messages)) {
    // When not sending a room message the SDK can share cross-signing secrets with this user's
    // own devices following device verification. It must not share room keys with other accounts.
    if(!permit && uid===self)continue;
    const allowed=permit?.allowed.get(uid);
    if(!allowed || !devices || Object.keys(devices).some(did=>!allowed.has(did)))fail("unverified");
  }
}
