import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { expect, test } from "@playwright/test";

// No signed-in profile or production traffic. Exercise the exact local storage
// helper (including transaction rollback), not a memory Map or an IndexedDB mock.
test("contact hints never pin on read; exact trust is atomic and viewer-scoped", async ({ page }) => {
  const origin = "http://127.0.0.1:34738";
  const source = stripTypeScriptTypes(readFileSync(new URL("../apps/web/src/lib/e2ee/native-peer-pin-history.ts", import.meta.url), "utf8"));
  await page.route(origin + "/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/history.mjs") return route.fulfill({ contentType:"text/javascript", body:source });
    return route.fulfill({ contentType:"text/html", body:"<!doctype html><title>Local pin test</title>" });
  });
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const url = "/history.mjs";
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
