// Synthetic records only. No account credentials or application endpoints.
import { DurableDmJournal, journalScope, openBrowserJournalStore } from "./journal.mjs";
const check = (v, msg) => { if (!v) throw Error(msg); };
async function denied(f, msg) { let caught = false; try { await f(); } catch { caught = true; } check(caught, msg); }
async function openDb(version) {
  return new Promise((ok, bad) => {
    const req = indexedDB.open("incommon-native-dm-journal-v1", version);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("journal", {keyPath: "scope"});
      req.result.createObjectStore("generation", {keyPath: "key"});
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => bad(req.error);
  });
}
function op(db, table, write, fn) {
  return new Promise((ok, bad) => {
    const tx = db.transaction(table, write ? "readwrite" : "readonly");
    const req = fn(tx.objectStore(table));
    tx.oncomplete = () => ok(req.result);
    tx.onabort = () => bad(tx.error);
  });
}
const alice = { protocol: 3, ownerId: "alice", deviceId: "a".repeat(16), conversationId: "dm",
  generation: 1, groupId: "icmls_" + "1".repeat(32), rosterHash: "A".repeat(43) };
const peer = "b".repeat(16), scope = journalScope(alice);
async function receive(j, seq) {
  const receipt = await j.begin("receive");
  const cached = await j.protect("private fixture " + seq, receipt, peer);
  await j.received(seq, receipt, cached);
}
export async function verify() {
  // Seed the previous, monolithic V3 representation using its actual WebCrypto
  // code and an actual version-2 database, including an unacknowledged send.
  const old = await openDb(2);
  const legacy = { load: k => op(old,"journal",false,s => s.get(k)), save: v => op(old,"journal",true,s => s.put(v)) };
  const predecessor = await DurableDmJournal.open(legacy, alice, true);
  for (let seq=1; seq<=4; seq++) await receive(predecessor, seq);
  const receipt = await predecessor.begin("send");
  const attachmentId = "A".repeat(43);
  const attachment = await predecessor.protect("private fixture file", receipt, alice.deviceId, attachmentId);
  const payload = JSON.stringify({generation:1,groupId:alice.groupId,rosterHash:alice.rosterHash,receipt,bytes:"YQ",attachmentIds:[attachmentId]});
  await predecessor.ready("send", payload, receipt, attachment);
  const separate = { ...alice, ownerId:"other" };
  await receive(await DurableDmJournal.open(legacy, separate, true), 1);
  const damaged = { ...alice, ownerId:"damaged" }, damagedKey = journalScope(damaged);
  const previous = await DurableDmJournal.open(legacy, damaged, true);
  await receive(previous, 1); await receive(previous, 2);
  const damagedMeta = await legacy.load(damagedKey);
  new Uint8Array(damagedMeta.timeline[1].ciphertext)[0] ^= 1;
  await legacy.save(damagedMeta);
  old.close();

  const store = await openBrowserJournalStore();
  const raw = await openDb(3);
  const getMeta = key => op(raw,"journal",false,s => s.get(key));
  const getRow = seq => op(raw,"history-v3",false,s => s.get([scope,seq]));
  const putRow = r => op(raw,"history-v3",true,s=>s.put(r));
  await denied(() => DurableDmJournal.open(store,damaged,false), "damaged legacy migration accepted");
  const damagedAfter = await getMeta(damagedKey);
  check(damagedAfter.timeline.length === 2 && damagedAfter.retainedSeqs === undefined &&
    await op(raw,"history-v3",false,s=>s.count(IDBKeyRange.bound([damagedKey],[damagedKey,[]]))) === 0,
    "failed migration committed partial history");
  const j = await DurableDmJournal.open(store, alice, false);
  check(j.pendingOutbox?.payload === payload, "pending ciphertext lost or changed in migration");
  const meta = await getMeta(scope);
  check(meta.timeline.length === 0 && meta.retainedSeqs.length === 4 && !meta.cacheKey.extractable, "invalid split journal metadata");
  check((await getMeta(journalScope(separate))).timeline.length === 1, "migration touched another owner");
  const sent = {seq:5, receipt, deviceId:alice.deviceId, bytes:"YQ", kind:"application", attachmentIds:[attachmentId]};
  await j.acknowledge(5,sent); await j.advanceOwn(sent);
  const migrated = await j.messageRecords({limit:5});
  check(migrated.map(v => v.seq).join(",") === "1,2,3,4,5" && migrated[4].text === "private fixture file" && migrated[4].attachmentId === attachmentId, "history or attachment lost");
  // Count persistent ciphertext writes, not time or physical disk I/O.
  let writes = 0;
  const add = IDBObjectStore.prototype.add, put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.add = function(...args) { if (this.name === "history-v3") writes++; return add.apply(this, args); };
  IDBObjectStore.prototype.put = function(...args) { if (this.name === "history-v3") writes++; return put.apply(this, args); };
  try { for (let seq=6; seq<=510; seq++) await receive(j,seq); }
  finally { IDBObjectStore.prototype.add = add; IDBObjectStore.prototype.put = put; }
  check(writes === 505, "retained ciphertext rewritten by unrelated appends");
  check(await getRow(10) === undefined && (await getMeta(scope)).timeline.length === 0, "expired history still retained");
  const range = IDBKeyRange.bound([scope, 1],[scope, Number.MAX_SAFE_INTEGER]);
  check(await op(raw,"history-v3",false,s=>s.count(range)) === 500, "incorrect physical retention count");
  store.close();
  const restarted = await openBrowserJournalStore();
  const current = await DurableDmJournal.open(restarted,alice,false);
  let reads = 0;
  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function(...args) { if (this.name === "history-v3") reads++; return get.apply(this,args); };
  let page;
  try { page = await current.messageRecords({limit:50,before:306}); } finally { IDBObjectStore.prototype.get = get; }
  check(reads === 50 && page.length === 50 && page[0].seq === 256 && page.at(-1).text === "private fixture 305", "wrong or over-read page");
  check((await current.messageRecords({seq:10,limit:1})).length === 0, "pruned row returned");
  await denied(() => DurableDmJournal.open(restarted, { ...alice, deviceId:"d".repeat(16) }, false), "other device opened history");

  // Sequence is authenticated: moving every encrypted field from another row
  // of the same scope does not turn it into the requested record.
  const before = await getRow(300);
  await putRow({ ...await getRow(299), seq:300 });
  await denied(() => current.messageRecords({seq:300,limit:1}), "relocated row accepted");
  await putRow(before);

  const orphan = { ...alice, ownerId: "orphan" }, orphanScope = journalScope(orphan);
  await putRow({ ...before, scope: orphanScope });
  await denied(() => DurableDmJournal.open(restarted,orphan,true), "orphaned timeline silently received a replacement key");
  check(await getMeta(orphanScope) === undefined, "missing metadata was overwritten");
  // Exercise fresh-generation creation too, not just lazy migrations.
  const fresh = {...alice, ownerId:"fresh"};
  const created = await DurableDmJournal.open(restarted,fresh,true);
  await receive(created,1);
  check((await created.messages())[0].text === "private fixture 1", "fresh split generation failed");

  // An asynchronous KeyPackage deadline is an opaque-operation field, only
  // on V3 publication; no free-form data or deadline on a message is allowed.
  const asyncScope = {...alice, ownerId:"async-package"};
  const publishing = await DurableDmJournal.open(restarted,asyncScope,true);
  const pkgReceipt = await publishing.begin("publishPackage");
  const pkg = {generation:1,groupId:asyncScope.groupId,rosterHash:asyncScope.rosterHash,bytes:"YQ",signature:"A".repeat(86)};
  await denied(() => publishing.ready("publishPackage",JSON.stringify({...pkg,packageExpiresAt:"tomorrow"}),pkgReceipt),"invalid async deadline accepted");
  const datedPackage = JSON.stringify({...pkg,packageExpiresAt:"2026-12-27T00:00:00.000Z"});
  await publishing.ready("publishPackage",datedPackage,pkgReceipt);
  const resumedPackage = await DurableDmJournal.open(restarted,asyncScope,false);
  check(resumedPackage.pendingOutbox?.payload === datedPackage,"signed deadline lost on durable reload");
  await resumedPackage.acknowledge();
  const msgReceipt = await resumedPackage.begin("send");
  await denied(() => resumedPackage.ready("send",JSON.stringify({generation:1,groupId:asyncScope.groupId,rosterHash:asyncScope.rosterHash,receipt:msgReceipt,bytes:"YQ",packageExpiresAt:"2026-12-27T00:00:00.000Z"}),msgReceipt),"package deadline accepted on app message");
  // Duplicate storage keys cannot replace old ciphertext. The transaction
  // that advances the cursor must abort too; reopening must be quarantined.
  await putRow({ ...before, seq:511 });
  await denied(() => receive(current,511), "duplicate persistent row ignored");
  const end = await getMeta(scope);
  check(end.cursor === 510 && end.phase === "quarantine" && end.retainedSeqs[0] === 11 && await getRow(11), "partial commit or prune survived the abort");
  await denied(() => current.messageRecords({limit:1}), "quarantined store still readable");
  restarted.close(); raw.close();
  return {retained: end.retainedSeqs.length, committed:end.cursor, pageReads:reads, writesPerReceived:writes/505};
}
