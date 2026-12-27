// IndexedDB cannot cancel an open request. Returning an error to the UI
// alone leaves a blocked request alive; if it later opens it can hold the
// next upgrade hostage. Never delete or recreate a vault to recover.
export function openNativeStorage(
  name:string, version:number, upgrade:(db:IDBDatabase)=>void,
  unavailable:string, busy = unavailable,
):Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open(name,version);
    let abandoned = false;
    const stop = (reason:string) => {
      clearTimeout(deadline);
      abandoned = true;
      reject(new Error(reason));
    };
    const deadline = setTimeout(() => stop(unavailable),15_000);
    req.onblocked = () => stop(busy);
    req.onerror = () => stop(unavailable);
    req.onupgradeneeded = () => {
      // The waiter (and its account lock) may have gone away. Abort the
      // versionchange transaction, never run stale schema work.
      if (abandoned) { req.transaction?.abort(); return; }
      try { upgrade(req.result); }
      catch { req.transaction?.abort(); stop(unavailable); }
    };
    req.onsuccess = () => {
      clearTimeout(deadline);
      const db = req.result;
      if (abandoned) { db.close(); return; }
      // A newer tab can upgrade after any transactions already in flight.
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}
