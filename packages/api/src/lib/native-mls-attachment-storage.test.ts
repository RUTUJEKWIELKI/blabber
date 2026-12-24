import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { isSafeUploadKey, type S3Config } from "./s3";
import { createNativeMediaS3Store, nativeMediaCandidate, NativeMediaFault, NATIVE_MEDIA_CACHE_CONTROL, NATIVE_MEDIA_CONTENT_TYPE,
  NATIVE_MEDIA_MAX_BYTES, NATIVE_MEDIA_RESERVATION_MS, type NativeMediaActor, type NativeMediaAuthority, type NativeMediaObject,
  type NativeMediaReservation, type NativeMediaScope, type NativeMediaStore } from "./native-mls-attachment-storage";

// All storage commands are captured in-process. No environment S3 config,
// cloud credentials, external request or production account is accepted.
const config: S3Config = { bucket: "public-assets", privateBucket: "private-native-test", endpoint: "http://127.0.0.1:1",
  accessKeyId: "fixture-access", secretAccessKey: "fixture-secret", region: "us-east-1", maxBytes: NATIVE_MEDIA_MAX_BYTES, uploadsEnabled: false };
const scope: NativeMediaScope = { conversationId: "one/thread#private", generation: 1, groupId: "native-group-fixture", rosterHash: randomBytes(32).toString("base64url"), epoch: 1 };
const alice: NativeMediaActor = { ownerId: "alice", sessionId: "alice-session", deviceId: "0123456789abcdef" };
const bob: NativeMediaActor = { ownerId: "bob", sessionId: "bob-session", deviceId: "fedcba9876543210" };
const eve: NativeMediaActor = { ownerId: "eve", sessionId: "eve-session", deviceId: "0123456789abcdee" };
const bytes = randomBytes(31), object: NativeMediaObject = { id: randomBytes(32).toString("base64url"), scope, size: bytes.length };
const receipt = "a-synthetic-ciphertext-delivery-receipt";
const denied = (code: string) => (error: unknown) => error instanceof NativeMediaFault && error.code === code && error.message === code;
const correct = (body: Readable, length = bytes.length) => ({ Body: body, ContentType: NATIVE_MEDIA_CONTENT_TYPE, ContentLength: length,
  CacheControl: NATIVE_MEDIA_CACHE_CONTROL, ContentDisposition: "attachment" });

test("explicit private bucket required; no public fallback", () => {
  const noCall = async () => assert.fail("storage must not run");
  for (const invalid of [{ ...config, privateBucket: undefined }, { ...config, privateBucket: config.bucket },
    { ...config, endpoint: undefined, accessKeyId: undefined, secretAccessKey: undefined }]) {
    assert.throws(() => createNativeMediaS3Store(invalid, noCall), denied("unavailable"));
  }
});

test("native storage commands write immutable opaque data, scoped keys; no public presign or original metadata", async () => {
  const seen: (PutObjectCommand | GetObjectCommand | DeleteObjectCommand)[] = [];
  const value = Buffer.from(bytes);
  const store = createNativeMediaS3Store(config, async (command, signal) => {
    assert.equal(signal.aborted, false); seen.push(command);
    if (command instanceof GetObjectCommand) return correct(Readable.from([value.subarray(0, 7), value.subarray(7)]));
    return {};
  });
  await store.put(object, value);
  const put = seen[0]! as PutObjectCommand;
  assert.deepEqual(Object.keys(put.input).sort(), ["Body", "Bucket", "CacheControl", "ChecksumSHA256", "ContentDisposition", "ContentLength", "ContentType", "IfNoneMatch", "Key"].sort());
  assert.equal(put.input.Bucket, config.privateBucket);
  assert.match(put.input.Key!, /^private\/native-mls\/v1\/[0-9a-f]{64}\/[A-Za-z0-9_-]{43}\.bin$/);
  assert.equal(isSafeUploadKey(put.input.Key), false, "ordinary owner delete cannot address native media");
  assert.equal(put.input.Key!.includes(scope.conversationId), false);
  assert.equal(put.input.ContentType, NATIVE_MEDIA_CONTENT_TYPE);
  assert.equal(put.input.ContentLength, value.length);
  assert.equal(put.input.ContentDisposition, "attachment");
  assert.equal(put.input.CacheControl, NATIVE_MEDIA_CACHE_CONTROL);
  assert.equal(put.input.IfNoneMatch, "*");
  assert.equal(put.input.ChecksumSHA256, createHash("sha256").update(value).digest("base64"));
  assert.deepEqual(put.input.Body, value);
  assert.notEqual(put.input.Body, value);
  assert.deepEqual(await store.get(object), value);
  assert.deepEqual(seen[1]!.input, { Bucket: config.privateBucket, Key: put.input.Key });
  await store.deleteRetired(object);
  assert.deepEqual(seen[2]!.input, { Bucket: config.privateBucket, Key: put.input.Key });
  await store.put({ ...object, scope: { ...scope, epoch: 2 } }, value);
  assert.notEqual(seen[3]!.input.Key, put.input.Key);
  await store.put({ ...object, scope: { ...scope, generation: 2 } }, value);
  await store.put({ ...object, scope: { ...scope, groupId: "replacement-group" } }, value);
  await store.put({ ...object, scope: { ...scope, rosterHash: randomBytes(32).toString("base64url") } }, value);
  assert.equal(new Set([put.input.Key, ...seen.slice(3).map(command => command.input.Key)]).size, 5);
  await store.put({ ...object, scope: { ...scope, protocol: 2 } }, value);
  assert.equal(seen.at(-1)!.input.Key,put.input.Key,"V2 storage namespace remains compatible");
  await store.put({ ...object, scope: { ...scope, protocol: 3 } }, value);
  assert.notEqual(seen.at(-1)!.input.Key,put.input.Key,"V3 uses a separate storage namespace");
});

test("unsafe ids and malformed sizes rejected before any S3 command", async () => {
  const store = createNativeMediaS3Store(config, async () => assert.fail("storage must not run"));
  for (const bad of [{ ...object, id: "../../public" }, { ...object, id: "z".repeat(43) }, { ...object, size: -1 },
    { ...object, size: NATIVE_MEDIA_MAX_BYTES + 1 }, { ...object, scope: { ...scope, generation: 0 } }, { ...object, scope: { ...scope, rosterHash: "not-a-hash" } }]) {
    await assert.rejects(store.get(bad), denied("invalid_request"));
    await assert.rejects(store.put(bad, bytes), denied("invalid_request"));
    await assert.rejects(store.deleteRetired(bad), denied("invalid_request"));
  }
  await assert.rejects(store.put(object, bytes.subarray(1)), denied("invalid_request"));
});

test("storage rejects altered response metadata, short/overlong streams, active content, and provider errors", async () => {
  const badBodies = [
    { ...correct(Readable.from([bytes])), ContentType: "image/svg+xml" },
    { ...correct(Readable.from([bytes])), ContentEncoding: "gzip" },
    { ...correct(Readable.from([bytes])), CacheControl: "public, max-age=60" },
    { ...correct(Readable.from([bytes])), ContentDisposition: "inline" },
    { ...correct(Readable.from([bytes])), Metadata: { filename: "private.txt" } },
    correct(Readable.from([bytes]), bytes.length - 1),
    correct(Readable.from([bytes.subarray(1)])),
    correct(Readable.from([bytes, Buffer.from("x")])),
    correct(Readable.from(["plaintext string"])),
  ];
  for (const b of badBodies) {
    const store = createNativeMediaS3Store(config, async () => b);
    await assert.rejects(store.get(object), denied("unavailable"));
    assert.equal(b.Body.destroyed, true);
  }
  const broken = createNativeMediaS3Store(config, async () => { throw new Error("internal url: https://secret.invalid/private?credential=hidden"); });
  await assert.rejects(broken.put(object, bytes), denied("unavailable"));
  await assert.rejects(broken.get(object), denied("unavailable"));
});

test("cancellation destroys an in-flight opaque read", async () => {
  let reading!: () => void;
  const started = new Promise<void>(resolve => { reading = resolve; });
  const body = new Readable({ read() { reading(); /* stall */ } });
  const store = createNativeMediaS3Store(config, async () => correct(body));
  const cancellation = new AbortController();
  const read = store.get(object, cancellation.signal);
  await started;
  cancellation.abort();
  await assert.rejects(read, denied("unavailable"));
  assert.equal(body.destroyed, true);
});

// A behavioral test double for the FUTURE native database ACL.
// This does not claim that the actual app has implemented device/session
// proof, conversation authorization, quota or compare-and-set transactions.
function fixture() {
  const records = new Map<string, { reservation: NativeMediaReservation; state: "reserved" | "complete" | "attached" | "retired" }>();
  const files = new Map<string, Buffer>();
  const calls: string[] = [];
  let generationActive = true, liveSessions = new Set([alice.sessionId, bob.sessionId]), revoked = new Set<string>();
  const valid = (actor: NativeMediaActor, candidate: NativeMediaScope) => generationActive &&
    JSON.stringify(candidate) === JSON.stringify(scope) && liveSessions.has(actor.sessionId) && !revoked.has(actor.deviceId) &&
    [alice, bob].some(device => device.ownerId === actor.ownerId && device.deviceId === actor.deviceId && device.sessionId === actor.sessionId);
  const authority: NativeMediaAuthority = {
    async reserve(actor, object, ttl) {
      calls.push("reserve");
      if (!valid(actor, object.scope)) throw new NativeMediaFault(404, "not_found");
      assert.equal(ttl, NATIVE_MEDIA_RESERVATION_MS);
      assert.equal(Object.keys(object).sort().join(), "id,scope,size");
      const reservation = { ...object, ...actor, expiresAt: new Date(Date.now() + ttl) };
      records.set(object.id, { reservation, state: "reserved" }); return reservation;
    },
    async complete(actor, reservation) {
      calls.push("complete");
      const row = records.get(reservation.id);
      if (!row || row.state !== "reserved" || !valid(actor, reservation.scope)) return false;
      row.state = "complete"; return true;
    },
    async abandon(reservation) {
      calls.push("abandon"); const row = records.get(reservation.id);
      if (row && row.state !== "attached") row.state = "retired";
    },
    async read(actor, target, id) {
      calls.push("read");
      const row = records.get(id);
      if (!valid(actor, target) || !row || row.state !== "attached") return null;
      return { id, scope: row.reservation.scope, size: row.reservation.size, deliveryReceipt: receipt };
    },
    async confirmRead(actor, grant) {
      calls.push("confirmRead");
      return valid(actor, grant.scope) && records.get(grant.id)?.state === "attached" && grant.deliveryReceipt === receipt;
    },
  };
  const store: NativeMediaStore = {
    async put(object, ciphertext) { calls.push("put"); assert.equal(Object.keys(object).sort().join(), "id,scope,size"); files.set(object.id, Buffer.from(ciphertext)); },
    async get(object) { calls.push("get"); return Buffer.from(files.get(object.id)!); },
    async deleteRetired(object) { calls.push("delete"); files.delete(object.id); },
  };
  return { authority, store, calls, records, files, service: nativeMediaCandidate(authority, store, 1024),
    attach(id: string) { const row = records.get(id); assert.equal(row?.state, "complete"); row!.state = "attached"; },
    invalidate() { generationActive = false; }, revoke(actor: NativeMediaActor) { revoked.add(actor.deviceId); }, endSession(actor: NativeMediaActor) { liveSessions.delete(actor.sessionId); } };
}

test("candidate passes only opaque bytes, reserves before storage and reads only attached active generation", async () => {
  const f = fixture();
  const ref = await f.service.upload(alice, scope, bytes, NATIVE_MEDIA_CONTENT_TYPE);
  assert.deepEqual(Object.keys(ref), ["id"]);
  assert.match(ref.id, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(f.calls, ["reserve", "put", "complete"]);
  for (const actor of [alice, bob, eve]) await assert.rejects(f.service.download(actor, scope, ref.id), denied("not_found"));
  assert.equal(f.calls.includes("get"), false, "completion cannot publish an unattached file");
  f.attach(ref.id);
  for (const actor of [alice, bob]) {
    const result = await f.service.download(actor, scope, ref.id);
    assert.deepEqual(result.bytes, bytes);
    assert.deepEqual(result.headers, { "Content-Type": NATIVE_MEDIA_CONTENT_TYPE, "Content-Length": String(bytes.length),
      "Cache-Control": NATIVE_MEDIA_CACHE_CONTROL, "Content-Disposition": "attachment", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  }
  const prior = f.calls.length;
  for (const [actor, target] of [[eve, scope], [bob, { ...scope, epoch: 2 }], [bob, { ...scope, generation: 2 }],
    [bob, { ...scope, conversationId: "other" }], [bob, { ...scope, groupId: "replacement-group" }],
    [bob, { ...scope, rosterHash: randomBytes(32).toString("base64url") }], [{ ...alice, ownerId: bob.ownerId }, scope]] as const) {
    await assert.rejects(f.service.download(actor, target, ref.id), denied("not_found"));
  }
  assert.equal(f.calls.slice(prior).includes("get"), false, "opaque ID possession alone never reaches storage");
  f.revoke(bob); await assert.rejects(f.service.download(bob, scope, ref.id), denied("not_found"));
  f.endSession(alice); await assert.rejects(f.service.download(alice, scope, ref.id), denied("not_found"));
});

test("candidate rejects plaintext/multipart, size/identity tampering, malformed scope before storage", async () => {
  const f = fixture();
  for (const mime of ["text/plain", "multipart/form-data; boundary=hello", "application/octet-stream; name=secret.txt"]) {
    await assert.rejects(f.service.upload(alice, scope, bytes, mime), denied("invalid_request"));
  }
  await assert.rejects(f.service.upload(alice, scope, Buffer.alloc(1025), NATIVE_MEDIA_CONTENT_TYPE), denied("too_large"));
  await assert.rejects(f.service.upload(alice, scope, Buffer.alloc(0), NATIVE_MEDIA_CONTENT_TYPE), denied("invalid_request"));
  await assert.rejects(f.service.upload({ ...alice, filename: "private.txt" } as NativeMediaActor, scope, bytes, NATIVE_MEDIA_CONTENT_TYPE), denied("invalid_request"));
  await assert.rejects(f.service.upload(alice, { ...scope, epoch: -1 }, bytes, NATIVE_MEDIA_CONTENT_TYPE), denied("invalid_request"));
  assert.deepEqual(f.calls, []);
  await assert.rejects(f.service.upload(eve, scope, bytes, NATIVE_MEDIA_CONTENT_TYPE), denied("not_found"));
  assert.deepEqual(f.calls, ["reserve"]);
});

test("candidate retires unreachable orphan if generation changes during PUT, no eager delete race", async () => {
  const f = fixture();
  const put = f.store.put;
  f.store.put = async (target, body) => { await put(target, body); f.invalidate(); };
  await assert.rejects(f.service.upload(alice, scope, bytes, NATIVE_MEDIA_CONTENT_TYPE), denied("stale_generation"));
  assert.deepEqual(f.calls, ["reserve", "put", "complete", "abandon"]);
  const [ref, row] = [...f.records][0]!;
  assert.equal(row.state, "retired");
  assert.equal(f.files.has(ref), true, "reference-aware cleanup must wait for possible uncertain PUT");
  await assert.rejects(f.service.download(alice, scope, ref), denied("not_found"));
});

test("candidate refuses stale bytes when membership changes while reading", async () => {
  const f = fixture();
  const ref = await f.service.upload(alice, scope, bytes, NATIVE_MEDIA_CONTENT_TYPE);
  f.attach(ref.id);
  const get = f.store.get;
  f.store.get = async target => { const result = await get(target); f.invalidate(); return result; };
  await assert.rejects(f.service.download(bob, scope, ref.id), denied("not_found"));
  assert.deepEqual(f.calls.slice(-3), ["read", "get", "confirmRead"]);
});

test("candidate aborts ambiguous PUT, no orphan publication or detail returned", async () => {
  const f = fixture(); const cancellation = new AbortController();
  f.store.put = async () => { cancellation.abort(); throw new Error("backend private upload URL or payload"); };
  await assert.rejects(f.service.upload(alice, scope, bytes, NATIVE_MEDIA_CONTENT_TYPE, cancellation.signal), denied("unavailable"));
  assert.equal([...f.records.values()][0]!.state, "retired");
  const f2 = fixture(); const originalReserve = f2.authority.reserve;
  f2.authority.reserve = async (...input) => ({ ...await originalReserve(...input), id: randomBytes(32).toString("base64url") });
  await assert.rejects(f2.service.upload(alice, scope, bytes, NATIVE_MEDIA_CONTENT_TYPE), denied("unavailable"));
  assert.deepEqual(f2.calls, ["reserve"], "invalid authority output cannot address S3");
});
