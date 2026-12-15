import { request as unixRequest } from "node:http";
import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { isPrivateIp } from "./social";

export function readerUrl(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      isIP(url.hostname) || !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(url.hostname)) throw Error("Unsupported address");
  url.hash = "";
  return url;
}

export function extractPage(html: string, url: URL) {
  type Node = DefaultTreeAdapterMap["node"];
  const blocks: { kind: string; text: string; href?: string }[] = [];
  let title = url.hostname;
  const stack: Node[] = [parse(html)];
  const skip = new Set(["script","style","noscript","svg","form","template","iframe","object","canvas"]);
  function textOf(node: Node) {
    const pending = [node];
    let text = "";
    while (pending.length && text.length < 3000) {
      const current = pending.pop()!;
      if ("value" in current) text += current.value;
      else if ("childNodes" in current && !skip.has(current.nodeName)) pending.push(...current.childNodes.slice(0, 500).reverse());
    }
    return text.replace(/\s+/g," ").trim().slice(0, 3000);
  }
  while (stack.length && blocks.length < 120) {
    const node = stack.pop()!;
    const kind = node.nodeName;
    if (skip.has(kind)) continue;
    if (kind === "title") title = textOf(node).slice(0,150) || title;
    else if (/^(h[1-4]|p|a|blockquote|pre)$/.test(kind)) {
      const text = textOf(node);
      if (!text) continue;
      if (kind === "a" && "attrs" in node) {
        const path = node.attrs.find(a => a.name === "href")?.value;
        if (!path || path.startsWith("#")) continue;
        try {
          const href = readerUrl(new URL(path, url).href).href;
          if (href.length <= 2048) blocks.push({kind,text,href});
        } catch { /* Unsupported destinations are omitted. */ }
      } else blocks.push({kind,text});
    } else if ("childNodes" in node) stack.push(...node.childNodes.slice(0, 500).reverse());
  }
  return { title, blocks };
}

async function request(url: URL, signal: AbortSignal, accept: string) {
  // Managed egress with no local DNS: only explicitly trusted exact hosts.
  const trusted = process.env.READER_TRUSTED_HOSTS?.split(",") ?? [];
  if (process.env.NODE_ENV !== "production" && trusted.includes(url.hostname)) {
    return fetch(url, { signal, redirect: "error", credentials: "omit", headers: { Accept: accept } });
  }
  const addresses = await lookup(url.hostname, { family: 4, all: true });
  const first = addresses[0];
  if (!first || addresses.some(({address}) => isPrivateIp(address) || address === "168.63.129.16" ||
    /^(192\.0\.|192\.88\.99\.|198\.(18|19|51)\.|203\.0\.113\.)/.test(address))) throw Error("Blocked");
  // Connect directly to the vetted address. Preserve the hostname for TLS.
  return new Promise<Response>((resolve,reject) => {
    get({ hostname: first.address, servername: url.hostname, agent: false, signal,
      path: url.pathname + url.search, headers: { Host: url.hostname, Accept: accept, "Accept-Encoding": "identity" },
    }, res => {
      if (res.statusCode !== 200) { res.destroy(); reject(Error("Unavailable")); return; }
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
        headers: { "content-type": res.headers["content-type"] ?? "" },
      }));
    }).on("error", reject);
  });
}

type Kind = "script" | "stylesheet";
const mime = {
  document: /^text\/html(?:;|$)/i,
  stylesheet: /^text\/css(?:;|$)/i,
  script: /^(application|text)\/(java|ecma)script(?:;|$)/i,
};

export function assetsFor(html: string, url: URL) {
  const files = new Map<string, Kind>();
  const stack: DefaultTreeAdapterMap["node"][] = [parse(html)];
  while (stack.length && files.size < 16) {
    const node = stack.pop()!;
    if ("childNodes" in node) stack.push(...node.childNodes.slice(0, 500).reverse());
    if (!("attrs" in node)) continue;
    const attr = (name: string) => node.attrs.find(a => a.name === name)?.value;
    const script = node.nodeName === "script";
    if (!script && !(node.nodeName === "link" && attr("rel")?.toLowerCase() === "stylesheet")) continue;
    const path = attr(script ? "src" : "href");
    if (!path || path.length > 2048) continue;
    try {
      const file = readerUrl(new URL(path, url).href);
      if (file.origin === url.origin && file.href.length <= 2048)
        files.set(file.href, script ? "script" : "stylesheet");
    } catch { /* Skip invalid resources. */ }
  }
  return files;
}

async function download(url: URL, kind: Kind | "document", signal: AbortSignal, budget: { left: number }) {
  const accept = kind === "document" ? "text/html" : kind === "stylesheet" ? "text/css" : "text/javascript, application/javascript";
  const response = await request(url, signal, accept);
  if (!response.body) throw Error("Empty");
  const reader = response.body.getReader();
  try {
    if (response.status !== 200 || !mime[kind].test(response.headers.get("content-type") ?? "")) throw Error("Unsupported");
    const chunks: Buffer[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks);
      size += value.byteLength;
      budget.left -= value.byteLength;
      if (size > 1_000_000 || budget.left < 0) throw Error("Too large");
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
}

function snapshot(socketPath: string, body: string, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const req = unixRequest({ socketPath, method: "POST", signal, agent: false }, res => {
      const parts: Buffer[] = [];
      let size = 0;
      res.on("error", reject);
      if (res.statusCode !== 200) { res.destroy(); reject(Error("Unavailable")); return; }
      res.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 1_500_000) res.destroy(Error("Oversized image"));
        else parts.push(chunk);
      });
      res.on("end", () => {
        const image = Buffer.concat(parts);
        if (image[0] !== 255 || image[1] !== 216 || image[2] !== 255) reject(Error("Invalid image"));
        else resolve(image.toString("base64"));
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

let rendering = false;
async function preview(url: URL, html: string, signal: AbortSignal) {
  const socket = process.env.READER_SOCKET;
  if (!socket || rendering) return;
  rendering = true;
  try {
    const queue = [...assetsFor(html, url)];
    const budget = { left: 4_000_000 };
    const assets: { href: string; kind: Kind; data: string }[] = [];
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (queue.length && budget.left > 0 && !signal.aborted) {
        const [href, kind] = queue.shift()!;
        try {
          const data = await download(new URL(href), kind, signal, budget);
          assets.push({ href, kind, data: data.toString("base64") });
        } catch { /* Missing assets never trigger a client fetch. */ }
      }
    }));
    return await snapshot(socket, JSON.stringify({ url: url.href, html, assets }), signal);
  } finally { rendering = false; }
}

export async function readPage(raw: string) {
  const url = readerUrl(raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const html = (await download(url, "document", controller.signal, { left: 1_000_000 })).toString();
    const page = extractPage(html, url);
    const image = await preview(url, html, AbortSignal.timeout(12000)).catch(() => undefined);
    return { ...page, image };
  } finally { clearTimeout(timer); controller.abort(); }
}
