import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, test, type Page } from "@playwright/test";

const origin = "http://127.0.0.1:34738";
async function serveContactModules(page: Page) {
  const actual = (file: string) => stripTypeScriptTypes(readFileSync(new URL("../apps/web/src/lib/e2ee/" + file + ".ts", import.meta.url), "utf8"));
  const modules = new Map([["/native-peer-pin-history", actual("native-peer-pin-history")], ["/native-first-contact", actual("native-first-contact")]]);
  // The retired-device entry point doesn't open the SDK or prove a new key.
  // Route its unused dependencies to fixtures so that this test exercises
  // its production IndexedDB/Web Locks code without network or WASM setup.
  modules.set("/native-dm-device.mjs", readFileSync(new URL("../apps/web/src/lib/e2ee/native-dm-device.mjs", import.meta.url), "utf8"));
  modules.set("/native-storage-open", actual("native-storage-open"));
  modules.set("/fixture-wire", "export const CipherSuite={Mls128Dhkemx25519Aes128gcmSha256Ed25519:1};");
  modules.set("/native-dm-config", "export const nativeHostedBuild=false,nativeProductionDmBuild=false;export const nativeHostedDocumentAllowed=()=>false;");
  modules.set("/native-account-recovery", "export const accountRecoveryProof=()=>{throw Error('UNEXPECTED_PROOF_CALL')};export const assertAccountRecoveryCredential=accountRecoveryProof;");
  await page.route(origin + "/**", route => {
    const path = new URL(route.request().url()).pathname;
    const body = modules.get(path);
    if (body !== undefined) return route.fulfill({ contentType:"text/javascript", body });
    return route.fulfill({ contentType:"text/html", body:`<!doctype html><title>Local pin test</title><script type="importmap">{"imports":{"@wireapp/core-crypto":"/fixture-wire"}}</script>` });
  });
  await page.goto(origin);
}

// No signed-in profile or production traffic. Exercise the exact local storage
// helper (including transaction rollback), not a memory Map or an IndexedDB mock.
test("contact hints never pin on read; exact trust is atomic and viewer-scoped", async ({ page }) => {
  await serveContactModules(page);
  const result = await page.evaluate(async () => {
    const url = "/native-peer-pin-history";
    const { transactOwnerPins: txn, summarizeLocalPins: summary, planVerifiedPins: plan } =
      await import(url) as typeof import("../apps/web/src/lib/e2ee/native-peer-pin-history");
    type Record = import("../apps/web/src/lib/e2ee/native-dm-device.mjs").DeviceRecord;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("local-pin-test",1);
      open.onupgradeneeded = () => open.result.createObjectStore("pins");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const first = { origin:location.origin,expectedOwnerId:"person-1",accountUuid:"uuid-1",deviceId:"device-1",bindingPublicKey:"key-1",mlsPublicKey:"mls-1" };
    const alt = { ...first, deviceId:"device-2",accountUuid:"uuid-2" };
    const collision = { ...first, bindingPublicKey:"other" };
    const other = { ...first, deviceId:"device-3",expectedOwnerId:"person-2" };
    const noOp = () => {};
    const inspect = (viewer: string, candidates: Record[]) => txn(db, viewer, "readonly", noOp, rows => summary(viewer,rows,candidates));
    const key = (viewer:string, row:Record) => [viewer, JSON.stringify([row.origin,row.expectedOwnerId,row.accountUuid,row.deviceId])];
    const add = (viewer:string, values:Record[]) => txn(db,viewer,"readwrite",noOp,(rows, store) => {
      const writes=plan(rows,values,new Set(values.map(row => row.deviceId)));
      for(const row of writes) store.put(row,key(viewer,row));
    });
    const firstSeen = await inspect("viewer-a",[alt,first]);
    const readAgain = await inspect("viewer-a",[alt,first]);
    await add("viewer-a",[first]);
    const same = await inspect("viewer-a",[first]);
    const rotation = await inspect("viewer-a",[alt]);
    const stranger = await inspect("viewer-b",[first]);
    let rejected = false, rolledBack = false;
    try { await add("viewer-a",[other,collision]); } catch { rejected = true; }
    try {
      await txn(db,"viewer-a","readwrite",noOp,(_rows,store) => {
        store.add(other,key("viewer-a",other)); store.add(first,key("viewer-a",first));
      });
    } catch { rolledBack = true; }
    const after = await inspect("viewer-a",[other,first]);
    db.close();
    return { firstSeen, readAgain, same, rotation, stranger, rejected, rolledBack, after };
  });
  const first = { pinnedDeviceIds:[], trustedDeviceIds:[], firstUseDeviceIds:["device-1"], changedDeviceIds:[] };
  const same = { pinnedDeviceIds:["device-1"], trustedDeviceIds:["device-1"], firstUseDeviceIds:[], changedDeviceIds:[] };
  expect(result).toEqual({ firstSeen:first, readAgain:first, same,
    rotation:{...first, firstUseDeviceIds:[], changedDeviceIds:["device-2"]},
    stranger:first, rejected:true, rolledBack:true, after:{...same, firstUseDeviceIds:["device-3"]} });
});


// Use the actual first-contact planner, local summary and transactional writer
// boundary. The fixture injects the explicit profile selection; it tests local
// provenance/authorization logic, not the hosted profile enrollment endpoint.
test("explicit first-contact policy in real IndexedDB never silently replaces known identities", async ({ page }) => {
  await serveContactModules(page);
  const result = await page.evaluate(async () => {
    const historyUrl = "/native-peer-pin-history", firstContactUrl = "/native-first-contact";
    const { transactOwnerPins: txn, independentlyVerified, samePinIdentity } =
      await import(historyUrl) as typeof import("../apps/web/src/lib/e2ee/native-peer-pin-history");
    const { summarizeFirstContact: summary, planFirstContactPins: plan } =
      await import(firstContactUrl) as typeof import("../apps/web/src/lib/e2ee/native-first-contact");
    type Record = import("../apps/web/src/lib/e2ee/native-dm-device.mjs").DeviceRecord;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("first-contact-test", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("pins");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const first = { origin:location.origin,expectedOwnerId:"person-1",accountUuid:"uuid-1",deviceId:"device-1",bindingPublicKey:"key-1",mlsPublicKey:"mls-1" };
    const alt = { ...first, deviceId:"device-2",accountUuid:"uuid-2" };
    const additional = { ...first, deviceId:"device-2" };
    const manual = { ...first, deviceId:"device-3",expectedOwnerId:"person-2" };
    const stranger = { ...first, deviceId:"device-4",expectedOwnerId:"person-3" };
    const own = { ...first, deviceId:"device-5",expectedOwnerId:"viewer-a" };
    const viewer = "viewer-a", noOp = () => {};
    const key = (owner:string,row:Record) => [owner, JSON.stringify([row.origin,row.expectedOwnerId,row.accountUuid,row.deviceId])];
    const inspect = (owner:string, candidates:Record[], enabled:boolean) => txn(db,owner,"readonly",noOp, rows=>summary(owner,rows,candidates,enabled));
    const read = (owner:string) => txn(db,owner,"readonly",noOp, rows=>rows);
    const install = (owner:string, peers:Record[], fingerprints:string[], choices:string[], enabled:boolean) => txn(db,owner,"readwrite",noOp,(rows, store) => {
      const writes = plan(owner, rows, peers, new Set(fingerprints), choices, enabled);
      for (const row of writes) store.put(row, key(owner,row));
      return writes.length;
    });
    const reject = async (operation:Promise<unknown>) => {
      try { await operation; return false; } catch { return true; }
    };
    // Seed an existing *legacy* independently verified row without provenance.
    await txn(db,viewer,"readwrite",noOp,(_rows,store) => { store.add(manual,key(viewer,manual)); });
    const disabled = await inspect(viewer,[first,alt,manual],false);
    const available = await inspect(viewer,[alt,first,manual],true);
    const repeat = await inspect(viewer,[first,alt,manual],true);
    const rowsAfterReads = await read(viewer);
    const deniedBeforeConsent = await reject(install(viewer,[first],[],[first.deviceId],false));
    const deniedNoSelection = await reject(install(viewer,[first],[],[],true));
    const deniedMultiple = await reject(install(viewer,[first,alt],[],[first.deviceId,alt.deviceId],true));
    const deniedOwn = await reject(install(viewer,[own],[],[own.deviceId],true));
    const rowsBeforeConsent = await read(viewer);
    // Explicit choice persists exactly selected first contact, not every candidate.
    const writes = await install(viewer,[first,manual],[],[first.deviceId],true);
    const after = await inspect(viewer,[first,alt,manual],true);
    const strictAfter = await inspect(viewer,[first,manual],false);
    const otherOwner = await inspect("viewer-b",[first,manual],true);
    const stored = await read(viewer);
    const reused = await install(viewer,[first,manual],[],[],true);
    const deniedStrictReuse = await reject(install(viewer,[first],[],[],false));
    const knownChanges = [
      { ...first, accountUuid:"replaced-uuid" },
      { ...first, bindingPublicKey:"replaced-binding" },
      { ...first, mlsPublicKey:"replaced-mls" },
      { ...first, deviceId:"replacement-device",accountUuid:"replacement-account" },
      additional,
    ];
    const blocks = await Promise.all(knownChanges.map(async changed => {
      const info = await inspect(viewer,[changed],true);
      return {
        warning:info.changedDeviceIds.includes(changed.deviceId),
        notFirst:info.firstUseDeviceIds.length===0,
        notTrusted:info.trustedDeviceIds.length===0,
        requestRejected:await reject(install(viewer,[changed],[],[changed.deviceId],true)),
      };
    }));
    // Known same device ID, changed material: even a proposed fresh independent
    // proof must not overwrite the old identity. Newly seen *different* device
    // IDs may be added after independent verification only.
    const deniedConflict = await reject(install(viewer,[stranger,knownChanges[1]!],[knownChanges[1]!.deviceId],[stranger.deviceId],true));
    const deniedDuplicate = await reject(install(viewer,[first,first],[],[],true));
    const rowsAfterDenial = await read(viewer);
    const upgrade = await install(viewer,[first], [first.deviceId], [], true);
    const addChecked = await install(viewer,[alt],[alt.deviceId],[],true);
    const finalRows = await read(viewer);
    const verifiedOnly = await inspect(viewer,[first,alt,manual,stranger],false);
    const priorKeysIntact = stored.every(row=>finalRows.some(newer=>samePinIdentity(row,newer)));
    const independentlyProved = finalRows.every(independentlyVerified);
    db.close();
    return { disabled,available,repeat,rowsAfterReads,deniedBeforeConsent,deniedNoSelection,deniedMultiple,deniedOwn,rowsBeforeConsent,writes,after,
      strictAfter,otherOwner,stored,reused,deniedStrictReuse,blocks,deniedConflict,deniedDuplicate,rowsAfterDenial,upgrade,addChecked,verifiedOnly,priorKeysIntact,independentlyProved };
  });
  const strict = { pinnedDeviceIds:["device-3"],trustedDeviceIds:["device-3"],firstUseDeviceIds:[],changedDeviceIds:[],tofuDeviceIds:[],tofuEnabled:false };
  const enabled = { ...strict,firstUseDeviceIds:["device-1"],tofuEnabled:true };
  expect(result.disabled).toEqual(strict);
  expect(result.available).toEqual(enabled);
  expect(result.repeat).toEqual(enabled);
  expect(result.rowsAfterReads.map(row => row.deviceId)).toEqual(["device-3"]);
  expect(result.rowsBeforeConsent).toEqual(result.rowsAfterReads);
  expect(result.deniedBeforeConsent && result.deniedNoSelection && result.deniedMultiple && result.deniedOwn).toBe(true);
  expect(result.writes).toBe(1);
  expect(result.after).toEqual({ ...enabled, trustedDeviceIds:["device-1","device-3"], tofuDeviceIds:["device-1"], firstUseDeviceIds:[], changedDeviceIds:["device-2"] });
  expect(result.strictAfter).toEqual({ ...strict, changedDeviceIds:["device-1"] });
  expect(result.otherOwner).toEqual({ ...enabled, pinnedDeviceIds:[],trustedDeviceIds:[],firstUseDeviceIds:["device-1","device-3"] });
  expect(result.stored.map(row=>[row.deviceId,row.trust])).toEqual([["device-1","tofu-v1"],["device-3",undefined]]);
  expect(result.reused).toBe(0);
  expect(result.deniedStrictReuse).toBe(true);
  expect(result.blocks).toEqual(Array(5).fill({warning:true,notFirst:true,notTrusted:true,requestRejected:true}));
  expect(result.deniedConflict && result.deniedDuplicate).toBe(true);
  expect(result.rowsAfterDenial).toEqual(result.stored);
  expect(result.upgrade).toBe(1);
  expect(result.addChecked).toBe(1);
  expect(result.verifiedOnly).toEqual({...strict, pinnedDeviceIds:["device-1","device-2","device-3"],trustedDeviceIds:["device-1","device-2","device-3"]});
  expect(result.priorKeysIntact && result.independentlyProved).toBe(true);
});


test("forgetting an authenticated retired local device preserves its account's prior contact pins", async ({ page }) => {
  await serveContactModules(page);
  const result = await page.evaluate(async () => {
    const deviceUrl = "/native-dm-device.mjs", historyUrl = "/native-peer-pin-history", firstContactUrl = "/native-first-contact";
    const { forgetRetiredNativeLocalDevice: forget, readNativeLocalDevice: readLocal, base64url } =
      await import(deviceUrl) as typeof import("../apps/web/src/lib/e2ee/native-dm-device.mjs");
    const { transactOwnerPins: txn } = await import(historyUrl) as typeof import("../apps/web/src/lib/e2ee/native-peer-pin-history");
    const { summarizeFirstContact: summary, planFirstContactPins: plan } =
      await import(firstContactUrl) as typeof import("../apps/web/src/lib/e2ee/native-first-contact");
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("incommon-native-mls-device-v1", 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore("devices");
        open.result.createObjectStore("pins");
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const owner = "viewer-a", otherOwner = "viewer-b", localId = "aaaaaaaaaaaaaaaa";
    const keyPair = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    const peer = {
      origin:location.origin,expectedOwnerId:"person-1",
      accountUuid:"00000000-0000-4000-8000-000000000001",deviceId:"1111111111111111",
      bindingPublicKey:base64url(new Uint8Array(await crypto.subtle.exportKey("raw",keyPair.publicKey))),
      mlsPublicKey:base64url(crypto.getRandomValues(new Uint8Array(32))),
    };
    const rotated = {...peer,deviceId:"2222222222222222",accountUuid:"00000000-0000-4000-8000-000000000002"};
    const ownerDevice = {...peer,expectedOwnerId:owner,deviceId:localId,state:"ready",trustProfile:"tofu-v1"};
    const unrelated = {...ownerDevice,expectedOwnerId:otherOwner,deviceId:"bbbbbbbbbbbbbbbb"};
    const pinKey = JSON.stringify([peer.origin,peer.expectedOwnerId,peer.accountUuid,peer.deviceId]);
    await new Promise<void>((resolve,reject) => {
      const write = db.transaction(["devices","pins"],"readwrite");
      write.objectStore("devices").add(ownerDevice,owner);
      write.objectStore("devices").add(unrelated,otherOwner);
      write.objectStore("pins").add({...peer,trust:"tofu-v1"},[owner,pinKey]);
      write.objectStore("pins").add({...peer,trust:"verified"},[otherOwner,pinKey]);
      write.oncomplete = () => resolve();
      write.onerror = write.onabort = () => reject(write.error);
    });
    const oldPins = await txn(db,owner,"readonly",()=>{},rows=>rows);
    const original = await readLocal(owner);
    const unrelatedOriginal = await readLocal(otherOwner);
    // Compare the exact local ID and require the fresh retirement check before
    // deleting anything. Capture both negative outcomes.
    let deniedUnretired = false, deniedDifferent = false, checkedWrong = false;
    try { await forget(owner,localId,async () => false); } catch { deniedUnretired = true; }
    try { await forget(owner,"ffffffffffffffff",async () => {checkedWrong=true;return true;}); } catch { deniedDifferent = true; }
    const before = await readLocal(owner);
    const verifiedCalls:string[]=[];
    const deleted = await forget(owner,localId,async id=>{verifiedCalls.push(id);return id===localId;});
    const after = await readLocal(owner);
    const unrelatedAfter = await readLocal(otherOwner);
    const retained = await txn(db,owner,"readonly",()=>{},rows=>rows);
    const unrelatedPins = await txn(db,otherOwner,"readonly",()=>{},rows=>rows);
    const detected = await txn(db,owner,"readonly",()=>{},rows=>summary(owner,rows,[rotated],true));
    let blocked = false;
    try { await txn(db,owner,"readwrite",()=>{},rows=>plan(owner,rows,[rotated],new Set(),[rotated.deviceId],true)); } catch{ blocked=true; }
    db.close();
    return {oldPins,original,unrelatedOriginal,deniedUnretired,deniedDifferent,checkedWrong,before,verifiedCalls,deleted,after,unrelatedAfter,retained,unrelatedPins,detected,blocked};
  });
  expect(result.deniedUnretired && result.deniedDifferent && !result.checkedWrong).toBe(true);
  expect(result.before).toEqual(result.original);
  expect(result.verifiedCalls).toEqual(["aaaaaaaaaaaaaaaa"]);
  expect(result.deleted).toBe(true);
  expect(result.after).toBeNull();
  expect(result.unrelatedAfter).toEqual(result.unrelatedOriginal);
  expect(result.retained).toEqual(result.oldPins);
  expect(result.retained.map(row=>row.trust)).toEqual(["tofu-v1"]);
  expect(result.unrelatedPins.map(row=>row.trust)).toEqual(["verified"]);
  expect(result.detected.changedDeviceIds).toEqual(["2222222222222222"]);
  expect(result.detected.firstUseDeviceIds).toEqual([]);
  expect(result.detected.trustedDeviceIds).toEqual([]);
  expect(result.blocked).toBe(true);
});
