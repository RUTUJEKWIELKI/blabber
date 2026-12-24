import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import { uploadEncryptedAttachment, readEncryptedAttachment, downloadEncryptedAttachment } from "./attachments";

// An actual local HTTP boundary, not a Matrix homeserver or room-authentication test.
it("transfers only opaque bytes across HTTP and recovers the exact file on the recipient", async () => {
  const canary = "Only the synthetic recipients should see this sentence.";
  const filename = "private-photo-fixture.png";
  const mime = "image/png";
  let stored: Buffer = Buffer.alloc(0);
  const requests: { method: string | undefined; url: string; headers: string }[] = [];
  const server = createServer(async (req, res) => {
    requests.push({ method: req.method, url: req.url ?? "", headers: JSON.stringify(req.headers) });
    if (req.method === "POST" && req.url === "/_matrix/media/v3/upload" && req.headers.authorization === "Bearer sender-fixture" &&
        req.headers["content-type"] === "application/octet-stream") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      stored = Buffer.concat(chunks);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ content_uri: "mxc://fixture.test/media123" }));
    } else if (req.method === "GET" && req.url === "/_matrix/client/v1/media/download/fixture.test/media123" &&
        req.headers.authorization === "Bearer recipient-fixture") {
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(stored.length) });
      res.end(stored);
    } else { res.writeHead(400); res.end(); }
  });
  vi.stubGlobal("Blob", NodeBlob);
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const base = { origin, serverName: "fixture.test" };
    const clearFile = new NodeFile([canary], filename, { type: mime }) as unknown as File;
    const content = await uploadEncryptedAttachment(clearFile, { ...base, accessToken: "sender-fixture" });
    const attachment = readEncryptedAttachment(content, base.serverName)!;
    const download = await downloadEncryptedAttachment(attachment, { ...base, accessToken: "recipient-fixture" });
    expect(await download.text()).toBe(canary);
    expect(attachment.name).toBe(filename);
    expect(download.type).toBe("application/octet-stream");
    expect(requests.map(r => [r.method, r.url])).toEqual([
      ["POST", "/_matrix/media/v3/upload"], ["GET", "/_matrix/client/v1/media/download/fixture.test/media123"],
    ]);
    expect(stored.length).toBe(Buffer.byteLength(canary));
    const observed = stored.toString("latin1") + JSON.stringify(requests);
    for (const secret of [canary, filename, mime, content.file.key.k, content.file.iv, content.file.hashes.sha256]) {
      expect(observed.includes(secret)).toBe(false);
    }
  } finally {
    vi.unstubAllGlobals();
    if (server.listening) {
      const stopped = once(server, "close");
      server.close();
      server.closeAllConnections();
      await stopped;
    }
  }
});
