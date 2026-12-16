import dns from "node:dns/promises";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { parse } from "parse5";
import { withTimeout } from "./resilience";

const PROOF_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PAGE_BYTES = 256 * 1024;

export function normalizeDomain(input: string): string | null {
  const value = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) return null;
  if (value.endsWith(".local") || value.endsWith(".internal") || value.endsWith(".localhost")) return null;
  return value;
}

export function domainTxtValue(token: string): string {
  return `incommon-verify=${token}`;
}

type Proof = {
  domain: string | null;
  domainToken: string | null;
  domainVerifiedAt: Date | null;
};

/** Never perform network requests on profile reads. A timestamp alone isn't evidence. */
export function profileDomain(meta: Proof | null, owner: boolean, now = Date.now()) {
  const domain = meta?.domain ?? null;
  const token = meta?.domainToken ?? null;
  const at = meta?.domainVerifiedAt?.getTime();
  const validProof = Boolean(domain && domain === normalizeDomain(domain) && token);
  const checkedAt = validProof && at != null && Number.isFinite(at) && at <= now ? at : null;
  const expiresAt = checkedAt != null ? checkedAt + PROOF_TTL_MS : null;
  const verified = expiresAt != null && expiresAt > now;
  const showTimes = verified || owner;
  return {
    domain: verified ? domain : null,
    domainVerified: verified,
    domainVerifiedAt: showTimes && checkedAt != null ? new Date(checkedAt).toISOString() : null,
    domainExpiresAt: showTimes && expiresAt != null ? new Date(expiresAt).toISOString() : null,
    pendingDomain: owner ? domain : null,
    domainToken: owner ? token : null,
  };
}

// Only globally routable addresses. BlockList matches normalized IPs, not text prefixes.
const reserved = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) reserved.addSubnet(network, bits, "ipv4");
reserved.addAddress("168.63.129.16", "ipv4");
for (const [network, bits] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) reserved.addSubnet(network, bits, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) return reserved.check(ip, "ipv4");
  if (isIP(ip) !== 6 || ip.includes("%")) return true;
  return !globalV6.check(ip, "ipv6") || reserved.check(ip, "ipv6");
}

function requestHomepage(domain: string, address: string, signal: AbortSignal): Promise<Response> {
  // Pin the vetted address while preserving the original HTTPS host and certificate check.
  return new Promise((resolve, reject) => {
    get({
      hostname: address, servername: domain, path: "/", agent: false, signal,
      headers: { Host: domain, Accept: "text/html", "Accept-Encoding": "identity", "User-Agent": "incommon-domain-verify/2" },
    }, (res) => {
      if (res.statusCode !== 200 || !/^(?:identity)?$/i.test(res.headers["content-encoding"] ?? "")) {
        res.destroy();
        const status = res.statusCode ?? 503;
        if (status >= 300 && status < 500 && ![408, 429].includes(status)) resolve(new Response(null, { status }));
        else reject(new Error("Domain homepage unavailable"));
        return;
      }
      resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
        headers: { "content-type": res.headers["content-type"] ?? "" },
      }));
    }).on("error", reject);
  });
}

async function matchesHead(response: Response, token: string) {
  if (!response.body) return false;
  const reader = response.body.getReader();
  try {
    if (response.status !== 200 || !/^text\/html(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return false;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PAGE_BYTES) return false;
      chunks.push(value);
    }
    const root = parse(Buffer.concat(chunks).toString("utf8")).childNodes.find(node => node.nodeName === "html");
    if (!root || !("childNodes" in root)) return false;
    const head = root.childNodes.find(node => node.nodeName === "head");
    if (!head || !("childNodes" in head)) return false;
    return head.childNodes.some(node => node.nodeName === "meta" && "attrs" in node &&
      node.attrs.some(attr => attr.name === "name" && attr.value.toLowerCase() === "incommon-verify") &&
      node.attrs.some(attr => attr.name === "content" && attr.value === token));
  } finally {
    await reader.cancel().catch(() => {});
  }
}

type DomainChecks = {
  resolveTxt?: (name: string) => Promise<string[][]>;
  lookupAll?: (name: string) => Promise<Array<{ address: string }>>;
  requestHomepage?: typeof requestHomepage;
};

/** Check the exact hostname only. No redirects, no page-load verification or proof caching. */
export async function verifyDomainToken(
  domain: string,
  token: string,
  deps: DomainChecks = {},
): Promise<{ verified: boolean; method: "dns" | "metatag" | null; reason?: "unavailable" }> {
  const failed = { verified: false, method: null };
  if (!token || normalizeDomain(domain) !== domain) return failed;
  const expected = domainTxtValue(token);
  const names = [domain, `_incommon-verify.${domain}`].filter(name => name.length <= 253);
  let unavailable = false;
  const matches = await Promise.all(names.map(async name => {
    try {
      const records = await withTimeout((deps.resolveTxt ?? dns.resolveTxt)(name), 3_000, "dns txt");
      return records.some(chunks => chunks.join("").trim() === expected);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : null;
      if (code !== "ENODATA" && code !== "ENOTFOUND") unavailable = true;
      return false;
    }
  }));
  if (matches.some(Boolean)) return { verified: true, method: "dns" };

  try {
    const resolve = deps.lookupAll ?? ((name: string) => dns.lookup(name, { all: true }));
    const rows = await withTimeout(resolve(domain), 3_000, "dns lookup");
    const first = rows.find(row => isIP(row.address) === 4) ?? rows[0];
    if (!first || rows.some(row => isPrivateIp(row.address))) return failed;
    const response = await (deps.requestHomepage ?? requestHomepage)(domain, first.address, AbortSignal.timeout(6_000));
    if (response.status >= 500 || [408, 429].includes(response.status)) unavailable = true;
    if (await matchesHead(response, token)) return { verified: true, method: "metatag" };
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code !== "ENODATA" && code !== "ENOTFOUND") unavailable = true;
  }
  return unavailable ? { ...failed, reason: "unavailable" } : failed;
}
