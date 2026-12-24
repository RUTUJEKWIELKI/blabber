import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachmentObjectUrl, downloadEncryptedAttachment, MAX_ATTACHMENT_BYTES, readEncryptedAttachment,
  uploadEncryptedAttachment, type SecureMediaTransport } from "./attachments";

const marker = "A-private-media-fixture-never-uploaded-as-plaintext";
const filename = "secret-photo.jpg";
const file = (name = filename, body = marker, type = "image/jpeg") => new NodeFile([body], name, { type }) as unknown as File;
const serverName = "matrix.example";
const origin = "https://homeserver.example";
const local = "mxc://" + serverName + "/LocalMedia_Id01";
const transport = (fetchFn: typeof fetch): SecureMediaTransport => ({ origin, serverName, fetchFn, accessToken: "fixture-token" });
function fixture() {
  let cipher: Uint8Array<ArrayBuffer> = new Uint8Array();
  const calls: { url: string; init?: RequestInit }[] = [];
  const media = transport(async (input, init) => {
    const url = input.toString();
    calls.push({ url, init });
    if (init?.method === "POST") {
      cipher = new Uint8Array(await new Response(init.body).arrayBuffer());
      return Response.json({ content_uri: local });
    }
    return new Response(cipher);
  });
  return { media, calls, bytes: () => cipher };
}
afterEach(() => vi.unstubAllGlobals());

describe("end-to-end Matrix file attachments", () => {
  it("round-trips through the maintained Rust crypto with no plaintext metadata at the media server", async () => {
    vi.stubGlobal("Blob", NodeBlob);
    const f = fixture();
    const event = await uploadEncryptedAttachment(file(), f.media);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe(origin + "/_matrix/media/v3/upload");
    expect(f.calls[0].init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" });
    expect(Array.from(new Headers(f.calls[0].init?.headers))).toEqual([
      ["authorization", "Bearer fixture-token"], ["content-type", "application/octet-stream"],
    ]);
    const visible = new TextDecoder().decode(f.bytes()) + f.calls[0].url;
    for (const secret of [marker, filename, "image/jpeg", event.file.key.k, event.file.iv]) expect(visible).not.toContain(secret);
    expect(event).toMatchObject({ msgtype: "m.file", body: filename, filename, file: { v: "v2", url: local }, info: { size: marker.length, mimetype: "image/jpeg" } });
    const parsed = readEncryptedAttachment(event, serverName)!;
    const blob = await downloadEncryptedAttachment(parsed, f.media);
    expect(f.calls[1].url).toBe(origin + "/_matrix/client/v1/media/download/matrix.example/LocalMedia_Id01");
    expect(f.calls[1].init).toMatchObject({ method: "GET", credentials: "omit", redirect: "error" });
    expect(blob.type).toBe("application/octet-stream");
    expect(await blob.text()).toBe(marker);
  });
  it("uses fresh encryption metadata for the same file and rejects tampered ciphertext", async () => {
    const f = fixture();
    const first = await uploadEncryptedAttachment(file(), f.media);
    const second = await uploadEncryptedAttachment(file(), f.media);
    expect(first.file.key.k).not.toBe(second.file.key.k);
    expect(first.file.hashes.sha256).not.toBe(second.file.hashes.sha256);
    f.bytes()[0] ^= 1;
    await expect(downloadEncryptedAttachment(readEncryptedAttachment(second, serverName)!, f.media)).rejects.toThrow("invalid");
  });
  it("never fetches a sender-supplied web URL, remote MXC, traversal path, query, or fragment", async () => {
    const f = fixture();
    const event = await uploadEncryptedAttachment(file(), f.media);
    const get = vi.fn();
    for (const url of ["https://other.invalid/private", "mxc://different.example/ABC", "mxc://matrix.example@example.invalid/x",
      "mxc://matrix.example/a%2Fb", "mxc://matrix.example/..", local + "?via=outside", local + "#key"]) {
      const bad = { ...event, file: { ...event.file, url } };
      expect(readEncryptedAttachment(bad, serverName)).toBeUndefined();
      await expect(downloadEncryptedAttachment({ name: filename, mime: "image/jpeg", size: marker.length, file: bad.file },
        transport(get))).rejects.toThrow("invalid");
    }
    expect(get).not.toHaveBeenCalled();
  });
  it("rejects malformed, unencrypted, unsafe-name, or thumbnail-bearing descriptors", async () => {
    const event = await uploadEncryptedAttachment(file(), fixture().media);
    for (const bad of [{ ...event, url: local }, { ...event, filename: "../photo" }, { ...event, filename: "a\u202eexe" },
      { ...event, info: { ...event.info, thumbnail_url: "https://remote.invalid/tracking" } },
      { ...event, info: { ...event.info, size: 0 } }, { ...event, info: { ...event.info, size: MAX_ATTACHMENT_BYTES + 1 } },
      { ...event, file: { ...event.file, v: "v1" } }, { ...event, file: { ...event.file, iv: "wrong-length" } },
      { ...event, file: { ...event.file, hashes: {} } }, { ...event, file: { ...event.file, key: { ...event.file.key, k: "x" } } }]) {
      expect(readEncryptedAttachment(bad, serverName)).toBeUndefined();
    }
  });
  it("only accepts canonical Matrix v2 descriptors before downloading", async () => {
    const f = fixture();
    const event = await uploadEncryptedAttachment(file(), f.media);
    const { file: original } = event;
    const get = vi.fn();
    for (const bad of [
      { ...original, iv: original.iv.slice(0, -1) + "B" },
      { ...original, hashes: { sha256: original.hashes.sha256.slice(0, -1) + "B" } },
      { ...original, key: { ...original.key, k: original.key.k.slice(0, -1) + "B" } },
      { ...original, key: { ...original.key, key_ops: ["decrypt", "decrypt"] } },
      { ...original, key: { ...original.key, alg: "unsupported" } },
    ]) {
      expect(readEncryptedAttachment({ ...event, file: bad }, serverName)).toBeUndefined();
      await expect(downloadEncryptedAttachment({ file: bad, name: filename, size: marker.length, mime: "image/jpeg" },
        transport(get))).rejects.toThrow("invalid");
    }
    expect(get).not.toHaveBeenCalled();
  });
  it("does not release a download whose digest does not match the encrypted event", async () => {
    const f = fixture();
    const a = readEncryptedAttachment(await uploadEncryptedAttachment(file(), f.media), serverName)!;
    const digest = a.file.hashes.sha256;
    const otherDigest = (digest[0] === "A" ? "B" : "A") + digest.slice(1);
    await expect(downloadEncryptedAttachment({ ...a, file: { ...a.file, hashes: { sha256: otherDigest } } }, f.media)).rejects.toThrow("invalid");
  });
  it("returns opaque downloads even when the encrypted envelope describes active content", async () => {
    vi.stubGlobal("Blob", NodeBlob);
    for (const [name, type, content] of [["drawing.svg", "image/svg+xml", "<svg></svg>"], ["page.html", "text/html", "<p>Example</p>"]]) {
      const f = fixture();
      const event = await uploadEncryptedAttachment(file(name, content, type), f.media);
      const blob = await downloadEncryptedAttachment(readEncryptedAttachment(event, serverName)!, f.media);
      expect(blob.type).toBe("application/octet-stream");
      expect(await blob.text()).toBe(content);
      for (const { url, init } of f.calls) {
        expect(url).not.toContain(name);
        expect(new Headers(init?.headers).get("content-type")).not.toBe(type);
      }
    }
  });
  it("rejects incomplete or oversized downloads whether or not a content length was supplied", async () => {
    const f = fixture();
    const a = readEncryptedAttachment(await uploadEncryptedAttachment(file(), f.media), serverName)!;
    for (const response of [new Response(f.bytes().subarray(1)), new Response(new Uint8Array(a.size + 1)),
      new Response(f.bytes(), { headers: { "content-length": "1" } }),
      new Response(f.bytes(), { headers: { "content-length": String(MAX_ATTACHMENT_BYTES + 1) } })]) {
      await expect(downloadEncryptedAttachment(a, transport(async () => response))).rejects.toThrow("invalid");
    }
  });
  it("stops a streaming transfer at the size bound without waiting for more chunks", async () => {
    const f = fixture();
    const a = readEncryptedAttachment(await uploadEncryptedAttachment(file(), f.media), serverName)!;
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ start(c) { c.enqueue(f.bytes()); c.enqueue(new Uint8Array(1)); }, cancel }));
    await expect(downloadEncryptedAttachment(a, transport(async () => response))).rejects.toThrow("invalid");
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
  });
  it.each(["upload", "download"])("cancels a suspended %s response read when the session closes", async direction => {
    const f = fixture();
    const a = readEncryptedAttachment(await uploadEncryptedAttachment(file(), f.media), serverName)!;
    const controller = new AbortController();
    let reading!: () => void;
    const started = new Promise<void>(resolve => { reading = resolve; });
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ pull() { reading(); }, cancel }, { highWaterMark: 0 });
    const response = new Response(stream);
    const media = { ...transport(async () => response), signal: controller.signal };
    const operation = direction === "upload" ? uploadEncryptedAttachment(file(), media) : downloadEncryptedAttachment(a, media);
    await started;
    controller.abort();
    await expect(operation).rejects.toThrow("unavailable");
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.body?.locked).toBe(false);
  });
  it("refuses failed, redirected or remote-origin upload receipts instead of trying an anonymous route", async () => {
    for (const response of [Response.redirect("https://cdn.invalid/file"), Response.json({ content_uri: "mxc://elsewhere.invalid/file" }),
      new Response("x".repeat(8192)), new Response(null, { status: 401 })]) {
      const post = vi.fn(async () => response);
      await expect(uploadEncryptedAttachment(file(), transport(post))).rejects.toThrow();
      expect(post).toHaveBeenCalledTimes(1);
    }
    const post = vi.fn();
    await expect(uploadEncryptedAttachment(file(), { ...transport(post), origin: "http://unsafe.invalid" })).rejects.toThrow();
    await expect(uploadEncryptedAttachment(file(), { ...transport(post), signal: AbortSignal.abort() })).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
  });
  it("bounds and validates inputs before reading or uploading a file", async () => {
    const media = transport(vi.fn());
    const read = vi.fn();
    await expect(uploadEncryptedAttachment({ name: filename, size: MAX_ATTACHMENT_BYTES + 1, arrayBuffer: read } as unknown as File, media)).rejects.toThrow();
    await expect(uploadEncryptedAttachment(file("../unsafe"), media)).rejects.toThrow();
    await expect(uploadEncryptedAttachment(file(filename, ""), media)).rejects.toThrow();
    expect(read).not.toHaveBeenCalled(); expect(media.fetchFn).not.toHaveBeenCalled();
  });
  it("creates only download-only object URLs and exposes idempotent cleanup", () => {
    const make = vi.fn(() => "blob:local-fixture"), revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(class {}, { createObjectURL: make, revokeObjectURL: revoke }));
    expect(() => attachmentObjectUrl(new Blob(["<svg/>"], { type: "image/svg+xml" }))).toThrow("invalid");
    const lease = attachmentObjectUrl(new Blob(["file"], { type: "application/octet-stream" }));
    expect(lease.url).toBe("blob:local-fixture"); lease.revoke(); lease.revoke();
    expect(make).toHaveBeenCalledTimes(1); expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:local-fixture");
  });
});
