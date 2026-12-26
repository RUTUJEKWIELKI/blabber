/** Non-routable transaction adapter for a fixed, already admitted device roster.
 * Never pass a request body as the actor. This experiment does not authenticate
 * devices, validate MLS frames, or give clients a way to install a roster.
 */
import { createHash } from "node:crypto";

export class Rejected extends Error {
  constructor(status) { super("Delivery rejected"); this.status = status; }
}
const reject = status => { throw new Rejected(status); };
const bytes = body => {
  if (!(body instanceof Uint8Array) || body.byteLength < 1 || body.byteLength > 65536) reject(400);
  return Buffer.from(body);
};
const counter = value => {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value)>9223372036854775807n) reject(400);
  return value;
};
const stringId = value => typeof value === "string" && value.length >= 1 && value.length <= 255;
const requireActor = actor => { if (!stringId(actor?.account) || !stringId(actor?.device)) reject(403); };

export function deliveryStore(db) {
  async function currentGroup(tx, actor, group) {
    requireActor(actor);
    if (!stringId(group)) reject(404);
    // Membership predicate BEFORE locking: an unrelated account cannot lock a known group.
    const { rows: [head] } = await tx.query(`SELECT g.epoch::text AS epoch, g.closed, r.coordinator FROM lab_group g
      JOIN lab_roster r ON r.group_id=g.id JOIN lab_device d ON d.id=r.device_id
      WHERE g.id=$1 AND d.id=$2 AND d.owner_id=$3 AND NOT d.revoked FOR UPDATE OF g`,
      [group,actor.device,actor.account]);
    if (!head) reject(404);
    if (head.closed) reject(409);
    // Revoking any enrolled device fences this fixed roster. Serialize sends
    // with changes to device state, including in otherwise unrelated groups.
    const { rows } = await tx.query(`SELECT d.id,d.revoked FROM lab_roster r JOIN lab_device d ON d.id=r.device_id
      WHERE r.group_id=$1 ORDER BY d.id FOR SHARE OF d`, [group]);
    if (rows.some(d=>d.revoked)) reject(409);
    return { ...head, devices: rows.map(d=>d.id) };
  }
  return {
    async publishPackage(actor, input) {
      requireActor(actor); const body=bytes(input);
      // Stable public-content reference, not credential or password storage.
      const ref=createHash("sha256").update(body).digest();
      return db.transaction(async tx=>{
        const { rows }=await tx.query("SELECT id FROM lab_device WHERE id=$1 AND owner_id=$2 AND NOT revoked FOR UPDATE", [actor.device,actor.account]);
        if (!rows.length) reject(403);
        const {rows:[budget]}=await tx.query("SELECT count(*)::int AS n FROM lab_package WHERE device_id=$1 AND NOT claimed AND expires_at>now()",[actor.device]);
        if (budget.n>=16) reject(429);
        const {rows: inserted}=await tx.query(`INSERT INTO lab_package(ref,device_id,body,expires_at)
          VALUES ($1,$2,$3,now()+interval '10 minutes') ON CONFLICT(ref) DO NOTHING RETURNING device_id`,[ref,actor.device,body]);
        if (!inserted.length) reject(409);
        return ref.toString("hex");
      });
    },
    async claimPackage(actor, group, target) {
      return db.transaction(async tx=>{
        const head=await currentGroup(tx,actor,group);
        if (!head.coordinator || !head.devices.includes(target) || actor.device===target) reject(404);
        // All claimants on every group consume from the SAME device inventory.
        const {rows:[row]}=await tx.query(`UPDATE lab_package p SET claimed=true
          WHERE p.ref=(SELECT ref FROM lab_package WHERE device_id=$1 AND NOT claimed AND expires_at>now()
            ORDER BY expires_at,ref LIMIT 1 FOR UPDATE SKIP LOCKED)
          AND NOT p.claimed RETURNING p.body`,[target]);
        if (!row) reject(409);
        return Buffer.from(row.body);
      });
    },
    async append(actor, group, operation) {
      const {kind,receipt}=operation; const body=bytes(operation.body), epoch=counter(operation.epoch);
      if (!["application","commit"].includes(kind) || typeof receipt!=="string" ||
          !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(receipt)) reject(400);
      return db.transaction(async tx=>{
        const head=await currentGroup(tx,actor,group);
        const targets=operation.welcomes??[];
        if (!Array.isArray(targets) || targets.length>8 || (targets.length && kind!=="commit")) reject(400);
        const welcomes=new Map();
        for(const target of targets) {
          if (!target || target.device===actor.device || !head.devices.includes(target.device) || welcomes.has(target.device)) reject(400);
          welcomes.set(target.device,bytes(target.body));
        }
        const {rows:[existing]}=await tx.query(`SELECT seq::text,epoch::text,kind,body FROM lab_message
          WHERE group_id=$1 AND device_id=$2 AND receipt=$3`,[group,actor.device,receipt]);
        if (existing) {
          if (existing.kind!==kind || existing.epoch!==epoch || !body.equals(Buffer.from(existing.body))) reject(409);
          const {rows:saved}=await tx.query("SELECT device_id,body FROM lab_welcome WHERE group_id=$1 AND seq=$2",[group,existing.seq]);
          if (saved.length!==welcomes.size || saved.some(w=>!welcomes.get(w.device_id)?.equals(Buffer.from(w.body)))) reject(409);
          return existing.seq;
        }
        if (head.epoch!==epoch) reject(409);
        const {rows:[next]}=await tx.query(`UPDATE lab_group SET seq=seq+1,
          epoch=epoch+CASE WHEN $2='commit' THEN 1 ELSE 0 END WHERE id=$1 RETURNING seq::text`,[group,kind]);
        await tx.query(`INSERT INTO lab_message(group_id,seq,device_id,receipt,epoch,kind,body)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`,[group,next.seq,actor.device,receipt,epoch,kind,body]);
        for(const [device, welcome] of welcomes) {
          await tx.query("INSERT INTO lab_welcome(group_id,seq,device_id,body) VALUES($1,$2,$3,$4)",[group,next.seq,device,welcome]);
        }
        return next.seq;
      });
    },
    async read(actor, group, after="0") {
      counter(after);
      return db.transaction(async tx=>{
        await currentGroup(tx,actor,group);
        const {rows}=await tx.query(`SELECT m.seq::text,m.epoch::text,m.kind,m.body,m.device_id,w.body AS welcome FROM lab_message m
          LEFT JOIN lab_welcome w ON w.group_id=m.group_id AND w.seq=m.seq AND w.device_id=$3
          WHERE m.group_id=$1 AND m.seq>$2 ORDER BY m.seq LIMIT 16`,[group,after,actor.device]);
        return rows.map(({body,welcome,...row})=>({...row,body:Buffer.from(body),welcome:welcome?Buffer.from(welcome):null}));
      });
    }
  };
}
