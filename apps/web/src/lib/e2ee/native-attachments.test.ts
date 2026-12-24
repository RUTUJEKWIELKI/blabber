import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadNativeAttachment, MAX_NATIVE_ATTACHMENT_BYTES, MAX_NATIVE_ATTACHMENT_ENVELOPE_BYTES,
  nativeAttachmentObjectUrl, NATIVE_ATTACHMENT_CONTENT_TYPE, readAuthenticatedNativeAttachment,
  uploadNativeAttachment, type NativeAttachmentPort,
} from "./native-attachments";

const secret = "Synthetic private attachment body, authenticated inside the MLS message.";
const name = "private-drawing.svg";
const mime = "image/svg+xml";
const objectId = "fixtureOpaqueObjectId_abcd1234";
const file = (body = secret, filename = name, type = mime) => new NodeFile([body], filename, { type }) as unknown as File;
const encoding = new TextEncoder();
const decoder = new TextDecoder();
function fixture() {
  let stored: Uint8Array<ArrayBuffer> = new Uint8Array();
  const uploadCiphertext = vi.fn(async (ciphertext: Uint8Array<ArrayBuffer>) => { stored = Uint8Array.from(ciphertext); return { id: objectId }; });
  const downloadCiphertext = vi.fn(async (id: string) => {
    if (id !== objectId) return new Response(null, { status: 404 });
    return new Response(stored, { headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE } });
  });
  return { port: { uploadCiphertext, downloadCiphertext }, bytes: () => stored };
}
afterEach(() => vi.unstubAllGlobals());

describe("native opaque attachment package (actual maintained Rust WASM)", () => {
  it("round-trips only opaque storage bytes; all file metadata is MLS application plaintext", async () => {
    vi.stubGlobal("Blob", NodeBlob);
    const f = fixture();
    const payload = await uploadNativeAttachment(file(), f.port);
    const app = readAuthenticatedNativeAttachment(payload)!;
    expect(app).toMatchObject({ v: 1, type: "attachment", attachment: { id: objectId, name, mime,
      size: encoding.encode(secret).byteLength, encryption: { v: "v2" } } });
    expect(f.port.uploadCiphertext).toHaveBeenCalledTimes(1);
    const [ciphertext] = f.port.uploadCiphertext.mock.calls[0]!;
    expect(ciphertext).toBeInstanceOf(Uint8Array);
    expect(f.bytes().byteLength).toBe(app.attachment.size);
    for (const privateField of [secret, name, mime, app.attachment.encryption.key.k, app.attachment.encryption.iv, app.attachment.encryption.hashes.sha256]) {
      expect(decoder.decode(f.bytes()).includes(privateField)).toBe(false);
    }
    const restored = await downloadNativeAttachment(payload, f.port);
    expect(f.port.downloadCiphertext).toHaveBeenCalledExactlyOnceWith(objectId, undefined);
    expect(restored.name).toBe(name);
    expect(restored.blob.type).toBe(NATIVE_ATTACHMENT_CONTENT_TYPE);
    expect(await restored.blob.text()).toBe(secret);
    payload.fill(0);
  });
  it("rejects corrupted stored bytes and incomplete transfer without releasing a file", async () => {
    const f = fixture();
    const payload = await uploadNativeAttachment(file(), f.port);
    const corrupt = Uint8Array.from(f.bytes());
    corrupt[0] ^= 1;
    for (const value of [corrupt, corrupt.slice(1), new Uint8Array(corrupt.length + 1)]) {
      await expect(downloadNativeAttachment(payload, { ...f.port, downloadCiphertext: async () =>
        new Response(value, { headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE } }) })).rejects.toThrow("native-attachment-invalid");
    }
  });
  it("requires a canonical bounded MLS application envelope and never follows descriptor URLs", async () => {
    const f = fixture();
    const payload = await uploadNativeAttachment(file(), f.port);
    const app = readAuthenticatedNativeAttachment(payload)!;
    const a = app.attachment;
    const enc = a.encryption;
    const bad = [
      { ...app, v: 2 }, { ...app, type: "text" }, { ...app, content: secret },
      { ...app, attachment: { ...a, id: "https://example.invalid/object" } },
      { ...app, attachment: { ...a, id: "../../private-object" } },
      { ...app, attachment: { ...a, url: "https://example.invalid/object" } },
      { ...app, attachment: { ...a, name: "../private" } }, { ...app, attachment: { ...a, name: "nul.txt" } },
      { ...app, attachment: { ...a, name: "bad\u202ename.png" } }, { ...app, attachment: { ...a, mime: "text/html;charset=utf-8" } },
      { ...app, attachment: { ...a, size: 0 } }, { ...app, attachment: { ...a, size: MAX_NATIVE_ATTACHMENT_BYTES + 1 } },
      { ...app, attachment: { ...a, encryption: { ...enc, iv: enc.iv.slice(0, -1) + "B" } } },
      { ...app, attachment: { ...a, encryption: { ...enc, hashes: { sha256: enc.hashes.sha256.slice(0, -1) + "B" } } } },
      { ...app, attachment: { ...a, encryption: { ...enc, key: { ...enc.key, k: enc.key.k.slice(0, -1) + "B" } } } },
      { ...app, attachment: { ...a, encryption: { ...enc, key: { ...enc.key, key_ops: ["encrypt", "encrypt"] } } } },
    ];
    const invalidPayloads = [...bad.map(v => encoding.encode(JSON.stringify(v))), encoding.encode(" " + decoder.decode(payload)),
      encoding.encode(decoder.decode(payload).replace('"v":1,', '"v":1,"v":1,')), new Uint8Array(MAX_NATIVE_ATTACHMENT_ENVELOPE_BYTES + 1), new Uint8Array([0xff])];
    for (const invalid of invalidPayloads) {
      expect(readAuthenticatedNativeAttachment(invalid)).toBeUndefined();
      await expect(downloadNativeAttachment(invalid, f.port)).rejects.toThrow("native-attachment-invalid");
    }
    expect(f.port.downloadCiphertext).not.toHaveBeenCalled();
  });
  it("accepts real foreign-realm Uint8Array output, never a spoofed or different view", async () => {
    const f = fixture();
    const payload = await uploadNativeAttachment(file(), f.port);
    const otherRealm = runInNewContext("Uint8Array.from(bytes)", { bytes: Array.from(payload) }) as Uint8Array;
    expect(otherRealm instanceof Uint8Array).toBe(false);
    expect(readAuthenticatedNativeAttachment(otherRealm)).toEqual(readAuthenticatedNativeAttachment(payload));
    const spoof = Uint16Array.from(payload);
    Object.defineProperty(spoof, Symbol.toStringTag, { value: "Uint8Array" });
    for (const bad of [spoof, new DataView(new ArrayBuffer(payload.length)), Object.create(Uint8Array.prototype)]) {
      expect(readAuthenticatedNativeAttachment(bad as Uint8Array)).toBeUndefined();
    }
  });
  it("uploads a fresh encrypted object each time; storage must return only the opaque receipt", async () => {
    const f = fixture();
    const first = readAuthenticatedNativeAttachment(await uploadNativeAttachment(file(), f.port))!;
    const second = readAuthenticatedNativeAttachment(await uploadNativeAttachment(file(), f.port))!;
    expect(first.attachment.encryption.key.k).not.toBe(second.attachment.encryption.key.k);
    expect(first.attachment.encryption.hashes.sha256).not.toBe(second.attachment.encryption.hashes.sha256);
    for (const receipt of [{ id: "https://remote.invalid/path" }, { id: objectId, url: "https://remote.invalid/path" }, { id: "too-short" }, undefined]) {
      await expect(uploadNativeAttachment(file(), { ...f.port, uploadCiphertext: async () => receipt })).rejects.toThrow("native-attachment-invalid");
    }
  });
  it("validates file size, name and cancellation before reading or storing bytes", async () => {
    const f = fixture();
    const read = vi.fn();
    const tooBig = { name, type: mime, size: MAX_NATIVE_ATTACHMENT_BYTES + 1, arrayBuffer: read } as unknown as File;
    for (const bad of [tooBig, file(""), file(secret, "../drawing.svg"), file(secret, "NUL.txt")]) {
      await expect(uploadNativeAttachment(bad, f.port)).rejects.toThrow("native-attachment-invalid");
    }
    await expect(uploadNativeAttachment(file(), f.port, AbortSignal.abort())).rejects.toThrow("native-attachment-unavailable");
    expect(f.port.uploadCiphertext).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    await expect(uploadNativeAttachment({ name, type: mime, size: 2, arrayBuffer: async () => new ArrayBuffer(1) } as File, f.port)).rejects.toThrow("native-attachment-invalid");
  });
  it("refuses nonopaque responses, invalid declared lengths, redirects and oversize streams", async () => {
    const f = fixture();
    const payload = await uploadNativeAttachment(file(), f.port);
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(f.bytes()); c.enqueue(new Uint8Array(1)); }, cancel });
    const bad = [
      new Response(f.bytes(), { headers: { "content-type": mime } }), new Response(f.bytes()),
      new Response(f.bytes(), { headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE, "content-length": "1" } }),
      new Response(f.bytes(), { headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE, "content-encoding": "gzip" } }),
      Response.redirect("https://remote.invalid/object"),
      new Response(stream, { headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE } }),
    ];
    for (const response of bad) await expect(downloadNativeAttachment(payload, { ...f.port, downloadCiphertext: async () => response })).rejects.toThrow("native-attachment-invalid");
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
  });
  it("cancels a suspended download when the native session closes", async () => {
    const f = fixture();
    const payload = await uploadNativeAttachment(file(), f.port);
    const controller = new AbortController();
    let reading!: () => void;
    const started = new Promise<void>(resolve => { reading = resolve; });
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ pull() { reading(); }, cancel }, { highWaterMark: 0 });
    const pending = downloadNativeAttachment(payload, { ...f.port, downloadCiphertext: async () =>
      new Response(stream, { headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE } }) }, controller.signal);
    await started;
    controller.abort();
    await expect(pending).rejects.toThrow("native-attachment-unavailable");
    expect(cancel).toHaveBeenCalledOnce(); expect(stream.locked).toBe(false);
  });
  it("discards a late upload receipt after cancellation and releases only explicit opaque download leases", async () => {
    const controller = new AbortController();
    const f = fixture();
    await expect(uploadNativeAttachment(file(), { ...f.port, uploadCiphertext: async () => { controller.abort(); return {id: objectId}; } }, controller.signal)).rejects.toThrow("native-attachment-unavailable");
    const create = vi.fn(() => "blob:native-fixture");
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL:create, revokeObjectURL:revoke }));
    expect(() => nativeAttachmentObjectUrl(new Blob(["<svg/>"], { type: "image/svg+xml" }))).toThrow("native-attachment-invalid");
    const local = nativeAttachmentObjectUrl(new Blob(["<svg/>"], { type: NATIVE_ATTACHMENT_CONTENT_TYPE }));
    local.revoke(); local.revoke();
    expect(create).toHaveBeenCalledOnce(); expect(revoke).toHaveBeenCalledExactlyOnceWith(local.url);
  });
  it("maps storage and file-reader errors to stable codes instead of exposing private details", async () => {
    const f = fixture();
    const privateError = new Error("fixture private filename or authorization URL");
    await expect(uploadNativeAttachment({ name, type: mime, size: 2, arrayBuffer: async () => { throw privateError; } } as unknown as File, f.port)).rejects.toThrow(/^native-attachment-unavailable$/);
    await expect(uploadNativeAttachment(file(), { ...f.port, uploadCiphertext: async () => { throw privateError; } })).rejects.toThrow(/^native-attachment-unavailable$/);
    const payload = await uploadNativeAttachment(file(), f.port);
    await expect(downloadNativeAttachment(payload, { ...f.port, downloadCiphertext: async () => { throw privateError; } })).rejects.toThrow(/^native-attachment-unavailable$/);
  });
  it("uses raw octet-stream at a real local HTTP storage boundary, without Matrix or MLS server hosting", async () => {
    vi.stubGlobal("Blob", NodeBlob);
    let stored: Buffer = Buffer.alloc(0);
    const observed: string[] = [];
    const server = createServer(async (req, res) => {
      observed.push(req.method + " " + req.url + " " + JSON.stringify(req.headers));
      if (req.method === "POST" && req.url === "/opaque" && req.headers["content-type"] === NATIVE_ATTACHMENT_CONTENT_TYPE) {
        const parts: Buffer[] = []; for await (const chunk of req) parts.push(Buffer.from(chunk)); stored = Buffer.concat(parts);
        res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: objectId }));
      } else if (req.method === "GET" && req.url === "/opaque/" + objectId) {
        res.writeHead(200, { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE, "content-length": String(stored.length) }); res.end(stored);
      } else { res.writeHead(404); res.end(); }
    });
    try {
      server.listen(0, "127.0.0.1"); await once(server, "listening");
      const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
      const port: NativeAttachmentPort = {
        async uploadCiphertext(bytes, signal) {
          const response = await fetch(origin + "/opaque", { method: "POST", body: bytes, headers: { "content-type": NATIVE_ATTACHMENT_CONTENT_TYPE }, redirect: "error", signal });
          expect(response.ok).toBe(true); return response.json();
        },
        async downloadCiphertext(id, signal) { return fetch(origin + "/opaque/" + encodeURIComponent(id), { redirect: "error", signal }); },
      };
      const payload = await uploadNativeAttachment(file(), port);
      const { blob } = await downloadNativeAttachment(payload, port);
      expect(await blob.text()).toBe(secret);
      const enc = readAuthenticatedNativeAttachment(payload)!.attachment.encryption;
      const all = observed.join("\n") + stored.toString("latin1");
      for (const privateField of [name, mime, secret, enc.key.k, enc.iv, enc.hashes.sha256]) expect(all.includes(privateField)).toBe(false);
      expect(observed.length).toBe(2);
    } finally {
      if (server.listening) { const stopped = once(server, "close"); server.close(); server.closeAllConnections(); await stopped; }
    }
  });
});
