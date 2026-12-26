import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Database } from "@blabber/db";
import {
  nativeMediaCandidate, NativeMediaFault, NATIVE_MEDIA_CONTENT_TYPE, type NativeMediaActor, type NativeMediaAuthority,
  type NativeMediaReadGrant, type NativeMediaScope, type NativeMediaStore,
} from "@blabber/api/lib/native-mls-attachment-storage";

type Tx = Omit<Database, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;
/** The caller must pass the real native v2 head/roster/approval authorization, not a second media membership check. */
export type MediaAdmission = (tx: Tx, actor: NativeMediaActor, scope: NativeMediaScope) => Promise<unknown>;
const rejected = (error: unknown) => error instanceof NativeMediaFault;
const scopeOf = (conv: string, value: Omit<NativeMediaScope, "conversationId" | "epoch">): NativeMediaScope => ({
  conversationId: conv, generation: value.generation, groupId: value.groupId, rosterHash: value.rosterHash, epoch: 1,
});
function actorOf(device: { ownerId: string; deviceId: string; sessionId: string }): NativeMediaActor {
  return { ownerId: device.ownerId, deviceId: device.deviceId, sessionId: device.sessionId };
}
const latch = () => { let open!: () => void; const ready = new Promise<void>(resolve => { open = resolve; }); return { ready, open }; };

/**
 * Disposable PostgreSQL-only media authority assurance fixture. This is NOT a
 * production migration or a mounted authority. It uses real DB transactions,
 * database-wall-clock expiry, immutable exact-scope reservation rows, and the
 * caller's real native admission function. Objects are synthetic opaque bytes.
 * Publication in the actual native append transaction and provider/storage
 * policy still require separate implementation and browser acceptance.
 */
export async function beginNativeMediaAuthorityFixture(options: {
  db: Database;
  admit: MediaAdmission;
  conversationId: string;
  first: Omit<NativeMediaScope, "conversationId" | "epoch">;
  uploader: NativeMediaActor;
  recipient: NativeMediaActor;
  outsider: NativeMediaActor;
  firstReceipt: string;
}) {
  const { db, admit, conversationId } = options;
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.equal(process.env.RUN_NATIVE_MLS_DM_PG, "1");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test");
  assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
  // Dedicated test-only table; runId isolates fixtures. No production schema or
  // API changes, no foreign-key cascade that would discard storage cleanup data.
  const runId = randomUUID();
  await db.$executeRaw`CREATE TABLE IF NOT EXISTS native_mls_media_assurance_fixture (
    run_id UUID NOT NULL, id TEXT NOT NULL, "conversationId" TEXT NOT NULL, generation INTEGER NOT NULL CHECK (generation>0),
    "groupId" TEXT NOT NULL, "rosterHash" TEXT NOT NULL, epoch INTEGER NOT NULL CHECK (epoch=1),
    "ownerId" TEXT NOT NULL, "deviceId" TEXT NOT NULL, "sessionId" TEXT NOT NULL,
    size INTEGER NOT NULL CHECK (size BETWEEN 1 AND 8388608), "expiresAt" TIMESTAMP(3) NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('reserved','complete','attached','retired')),
    receipt TEXT, PRIMARY KEY (run_id,id), CHECK ((state='attached')=(receipt IS NOT NULL))
  )`;
  const first = scopeOf(conversationId, options.first);
  const uploader = actorOf(options.uploader), recipient = actorOf(options.recipient), outsider = actorOf(options.outsider);
  const transaction = <T>(work:(tx:Tx)=>Promise<T>) => db.$transaction(work, { maxWait: 3000, timeout: 5000 });
  async function admission(tx: Tx, actor: NativeMediaActor, scope: NativeMediaScope) {
    try { await admit(tx, actor, scope); } catch { throw new NativeMediaFault(404,"not_found"); }
  }
  async function delivered(tx: Tx, scope: NativeMediaScope, deviceId: string, receipt: string) {
    return !!await tx.nativeMlsDmV2Envelope.findFirst({ where: { conversationId: scope.conversationId, generation: scope.generation,
      deviceId, receipt, kind: "application" }, select: { seq: true } });
  }
  const authority: NativeMediaAuthority = {
    reserve: (actor, object, ttl) => transaction(async tx => {
      await admission(tx, actor, object.scope);
      if(!Number.isSafeInteger(ttl)||ttl<=0||ttl>300_000) throw new NativeMediaFault(400,"invalid_request");
      // Native admission takes both owner locks and the conversation row lock.
      // These small fixture quotas therefore serialize across devices/threads.
      const [{count, total}] = await tx.$queryRaw<[{count:number; total:number}]>`SELECT count(*)::int AS count,coalesce(sum(size),0)::int AS total
        FROM native_mls_media_assurance_fixture WHERE run_id=${runId}::uuid AND "ownerId"=${actor.ownerId}
        AND (state='attached' OR (state IN ('reserved','complete') AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')))`;
      if (count>=6 || total+object.size>4096) throw new NativeMediaFault(409,"unavailable");
      const s=object.scope;
      const [{expiresAt}] = await tx.$queryRaw<[{expiresAt:Date}]>`INSERT INTO native_mls_media_assurance_fixture(run_id,id,"conversationId",generation,"groupId","rosterHash",epoch,"ownerId","deviceId","sessionId",size,"expiresAt",state)
        VALUES (${runId}::uuid,${object.id},${s.conversationId},${s.generation},${s.groupId},${s.rosterHash},${s.epoch},${actor.ownerId},${actor.deviceId},${actor.sessionId},${object.size},
          (clock_timestamp() AT TIME ZONE 'UTC') + (${ttl}::integer * INTERVAL '1 millisecond'),'reserved') RETURNING "expiresAt"`;
      return { ...object, ...actor, expiresAt };
    }),
    complete: (actor, r) => transaction(async tx => {
      try { await admission(tx, actor, r.scope); } catch { return false; }
      const s=r.scope;
      return await tx.$executeRaw`UPDATE native_mls_media_assurance_fixture SET state='complete' WHERE run_id=${runId}::uuid AND id=${r.id}
        AND "conversationId"=${s.conversationId} AND generation=${s.generation} AND "groupId"=${s.groupId} AND "rosterHash"=${s.rosterHash} AND epoch=${s.epoch}
        AND "ownerId"=${actor.ownerId} AND "deviceId"=${actor.deviceId} AND "sessionId"=${actor.sessionId} AND size=${r.size}
        AND state='reserved' AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')` ===1;
    }),
    async abandon(r) {
      const s=r.scope;
      // No current-scope admission needed to retire an inaccessible orphan.
      // The CAS refuses attached rows, including a concurrent bind winner.
      await db.$executeRaw`UPDATE native_mls_media_assurance_fixture SET state='retired' WHERE run_id=${runId}::uuid AND id=${r.id}
        AND "conversationId"=${s.conversationId} AND generation=${s.generation} AND "groupId"=${s.groupId} AND "rosterHash"=${s.rosterHash} AND epoch=${s.epoch}
        AND "ownerId"=${r.ownerId} AND "sessionId"=${r.sessionId} AND "deviceId"=${r.deviceId} AND size=${r.size} AND state IN ('reserved','complete')`;
    },
    read: (actor, s, id) => transaction(async tx => {
      try { await admission(tx, actor, s); } catch { return null; }
      const rows=await tx.$queryRaw<{size:number; receipt:string; deviceId:string}[]>`SELECT size,receipt,"deviceId" FROM native_mls_media_assurance_fixture
        WHERE run_id=${runId}::uuid AND id=${id} AND "conversationId"=${s.conversationId} AND generation=${s.generation} AND "groupId"=${s.groupId} AND "rosterHash"=${s.rosterHash}
        AND epoch=${s.epoch} AND state='attached' FOR SHARE`;
      const row=rows[0];
      if (!row || !await delivered(tx,s,row.deviceId,row.receipt)) return null;
      return { id, scope:s, size:row.size, deliveryReceipt:row.receipt };
    }),
    async confirmRead(actor, grant: NativeMediaReadGrant) {
      const fresh=await authority.read(actor,grant.scope,grant.id);
      return fresh!==null && fresh.deliveryReceipt===grant.deliveryReceipt && fresh.size===grant.size;
    },
  };
  // Fixture binding of an ALREADY admitted synthetic delivery for ACL tests.
  // The actual product must perform the binding inside delivery append, not
  // expose this helper or implement separate publication after admission.
  const bindForTest = (actor: NativeMediaActor, s: NativeMediaScope, id: string, receipt: string) => transaction(async tx => {
    await admission(tx,actor,s);
    if (!await delivered(tx,s,actor.deviceId,receipt)) return false;
    return await tx.$executeRaw`UPDATE native_mls_media_assurance_fixture SET state='attached',receipt=${receipt}
      WHERE run_id=${runId}::uuid AND id=${id} AND "conversationId"=${s.conversationId} AND generation=${s.generation} AND "groupId"=${s.groupId}
      AND "rosterHash"=${s.rosterHash} AND epoch=${s.epoch} AND "ownerId"=${actor.ownerId} AND "deviceId"=${actor.deviceId} AND "sessionId"=${actor.sessionId}
      AND state='complete' AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`===1;
  });
  const files=new Map<string,Buffer>();
  const checks={ put:0,get:0 };
  const storage: NativeMediaStore = {
    async put(o,bytes) { checks.put++; files.set(o.id,Buffer.from(bytes)); },
    async get(o) { checks.get++; return Buffer.from(files.get(o.id)!); },
    async deleteRetired(o) { files.delete(o.id); },
  };
  const service=nativeMediaCandidate(authority,storage,1024), bytes=randomBytes(73);
  const put=await service.upload(uploader,first,bytes,NATIVE_MEDIA_CONTENT_TYPE);
  assert.deepEqual(Object.keys(put),["id"]);
  await assert.rejects(service.download(recipient,first,put.id),rejected);
  assert.equal(checks.get,0,"unattached media must not reach storage");
  assert.equal(await bindForTest(uploader,first,put.id,randomUUID()),false,"no phantom delivery");
  assert.equal(await bindForTest(recipient,first,put.id,options.firstReceipt),false,"no foreign uploader bind");
  assert.equal(await bindForTest(uploader,first,put.id,options.firstReceipt),true);
  assert.deepEqual((await service.download(recipient,first,put.id)).bytes,bytes);
  const previousGets=checks.get;
  await assert.rejects(service.download(outsider,first,put.id),rejected);
  await assert.rejects(service.download({...recipient,sessionId:randomUUID()},first,put.id),rejected);
  await assert.rejects(service.download(recipient,{...first,groupId:"foreign-group"},put.id),rejected);
  await assert.rejects(service.download(recipient,{...first,rosterHash:randomBytes(32).toString("base64url")},put.id),rejected);
  assert.equal(checks.get,previousGets,"no unauthorized storage access");
  // Three writes fit the 4 KiB fixture budget; a fourth simultaneous write
  // must lose under the same authoritative owner/conversation locks.
  const priorPuts=checks.put;
  const quota=await Promise.allSettled(Array.from({length:4},()=>service.upload(uploader,first,randomBytes(1024),NATIVE_MEDIA_CONTENT_TYPE)));
  assert.equal(quota.filter(q=>q.status==="fulfilled").length,3);
  assert.equal(quota.filter(q=>q.status==="rejected").length,1);
  assert.equal(checks.put,priorPuts+3,"the quota loser never reaches storage");
  // Database UTC wall clock, not a browser timestamp, decides expiration.
  const expiring=await authority.reserve(uploader,{scope:first,id:randomBytes(32).toString("base64url"),size:17},1);
  await db.$queryRaw`SELECT 1::int AS n FROM pg_sleep(0.01)`;
  assert.equal(await authority.complete(uploader,expiring),false);
  await authority.abandon(expiring);
  // Suspend two separate operations until the native transport actually
  // retires/restarts the group. The S3 substitute sees only bytes, never ACL.
  const uploadReady=latch(),uploadFinish=latch(),readReady=latch(),readFinish=latch();
  const held=nativeMediaCandidate(authority,{
    ...storage,
    async put(o,b) { await storage.put(o,b); uploadReady.open(); await uploadFinish.ready; },
    async get(o) { const result=await storage.get(o);readReady.open();await readFinish.ready;return result; },
  },1024);
  const holdUpload=held.upload(uploader,first,bytes,NATIVE_MEDIA_CONTENT_TYPE);
  const holdRead=held.download(recipient,first,put.id);
  // Observe rejections immediately so a failing fixture cannot generate an unhandled promise.
  const staleUpload=assert.rejects(holdUpload,rejected);
  const staleRead=assert.rejects(holdRead,rejected);
  // Resolve only signalled after actual authorized storage entry. A failed
  // authorization is a test failure, not an indefinitely blocked harness.
  await Promise.race([Promise.all([uploadReady.ready,readReady.ready]), staleUpload.then(()=>{throw Error("Expected a held upload");}), staleRead.then(()=>{throw Error("Expected a held read");})]);
  let disposed=false;
  return {
    async afterRestart(nextInput: Omit<NativeMediaScope,"conversationId"|"epoch">, nextUploader: NativeMediaActor, nextReceipt: string) {
      uploadFinish.open(); readFinish.open();
      await Promise.all([staleUpload,staleRead]);
      const second=scopeOf(conversationId,nextInput), nextActor=actorOf(nextUploader);
      assert.ok(second.generation>first.generation);
      const [{n}]=await db.$queryRaw<[{n:number}]>`SELECT count(*)::int AS n FROM native_mls_media_assurance_fixture WHERE run_id=${runId}::uuid AND generation=${first.generation} AND state='retired'`;
      assert.ok(n>=2,"expiry and invalidated upload left durable retirement rows");
      const oldGets=checks.get;
      await assert.rejects(service.download(recipient,first,put.id),rejected);
      await assert.rejects(service.download(recipient,second,put.id),rejected);
      assert.equal(checks.get,oldGets);
      assert.equal(await bindForTest(nextActor,second,put.id,nextReceipt),false,"old IDs cannot cross into new scope");
      const fresh=await service.upload(nextActor,second,bytes,NATIVE_MEDIA_CONTENT_TYPE);
      assert.notEqual(fresh.id,put.id);
      assert.equal(await bindForTest(nextActor,second,fresh.id,nextReceipt),true);
      assert.deepEqual((await service.download(recipient,second,fresh.id)).bytes,bytes);
    },
    async dispose() {
      if(disposed) return;
      disposed=true;
      uploadFinish.open();readFinish.open();
      await Promise.allSettled([holdUpload,holdRead,staleUpload,staleRead]);
      await db.$executeRaw`DELETE FROM native_mls_media_assurance_fixture WHERE run_id=${runId}::uuid`;
      await db.$executeRaw`DROP TABLE IF EXISTS native_mls_media_assurance_fixture`;
      files.clear();
    },
  };
}
