import { isIP } from "node:net";

/**
 * Client IP identification behind a reverse proxy (security audit
 * 2026-12-22, item 1). One resolver feeds every consumer so they can
 * never disagree about who the client is:
 *
 * - Fastify `trustProxy` (req.ip for bot/invite routes),
 * - Better Auth `advanced.ipAddress.trustedProxies` (session IP and its
 *   per-IP rate limiter) — the server additionally rewrites
 *   X-Forwarded-For to the resolved address before handing the request
 *   to Better Auth, because Better Auth cannot see the socket peer and
 *   would otherwise trust a forged chain from a direct caller,
 * - the tRPC context (`ctx.ip`) for procedure rate limits.
 *
 * Topology: in the shipped compose files Caddy is the only ingress and
 * the API port is bound to localhost, so the socket peer of a proxied
 * request is the Caddy container. The operator declares that peer via
 * env; with nothing declared, X-Forwarded-For is ignored entirely and
 * the socket address is the client (safe default: no spoofing, at the
 * price of every proxied user sharing the proxy address in per-IP
 * limits until the proxy is declared).
 *
 * Two declaration styles, mutually exclusive:
 * - TRUSTED_PROXIES: comma-separated proxy IPs / CIDR ranges
 *   (e.g. "172.30.0.2" for the compose Caddy, "10.0.0.0/24" for a proxy
 *   subnet). The forwarded chain is walked right to left, trusted hops
 *   are skipped, the first untrusted address is the client. A direct
 *   caller whose socket address is not trusted cannot spoof anything:
 *   the header is ignored. Keep the list narrow — an address inside a
 *   trusted range is treated as a proxy hop, never as a client.
 * - TRUST_PROXY_HOPS: number of appending proxies in front of the API
 *   (e.g. 1 on Vercel, where the platform edge addresses cannot be
 *   enumerated). The client is that many hops left of the socket in
 *   the forwarded chain. This is only safe when the API is reachable
 *   exclusively through those proxies and each of them appends (or
 *   overwrites) X-Forwarded-For; a directly reachable API with hops
 *   set lets any caller forge the header.
 */

export type ProxyTrust = {
  /** Declared proxy IPs / CIDR ranges (TRUSTED_PROXIES). */
  trustedProxies: string[];
  /** Declared appending-proxy count (TRUST_PROXY_HOPS); 0 = unset. */
  hops: number;
};

export const NO_PROXY_TRUST: ProxyTrust = { trustedProxies: [], hops: 0 };

/** Raw bytes of an IP for CIDR comparison; null when not a valid IP. */
function ipToBytes(ip: string): Uint8Array | null {
  const normalized = normalizeIp(ip);
  if (!normalized) return null;
  if (isIP(normalized) === 4) {
    return Uint8Array.from(normalized.split(".").map((octet) => Number(octet)));
  }
  const groups = expandIpv6(normalized);
  if (!groups) return null;
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const group = Number.parseInt(groups[i]!, 16);
    bytes[i * 2] = group >> 8;
    bytes[i * 2 + 1] = group & 0xff;
  }
  return bytes;
}

function expandIpv6(ip: string): string[] | null {
  let value = ip;
  // A trailing dotted IPv4 counts as two 16-bit groups.
  const tailStart = value.lastIndexOf(":");
  const tail = value.slice(tailStart + 1);
  if (isIP(tail) === 4) {
    const [a = 0, b = 0, c = 0, d = 0] = tail.split(".").map(Number);
    value = `${value.slice(0, tailStart)}:${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const sides = value.split("::");
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(":") : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (sides.length === 1 ? missing !== 0 : missing < 0) return null;
  const groups = [...left, ...Array(Math.max(missing, 0)).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.map((group) => group.padStart(4, "0"));
}

/**
 * Canonical form for comparison and limiter keys: lowercase, brackets
 * and zone id stripped, IPv4-mapped IPv6 collapsed to IPv4. Returns
 * null for anything that is not an IP address.
 */
export function normalizeIp(value: string | null | undefined): string | null {
  if (!value) return null;
  let ip = value.trim().toLowerCase();
  if (ip.startsWith("[") && ip.endsWith("]")) ip = ip.slice(1, -1);
  const zone = ip.indexOf("%");
  if (zone !== -1) ip = ip.slice(0, zone);
  if (ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  return isIP(ip) ? ip : null;
}

type Cidr = { bytes: Uint8Array; prefix: number };

function parseCidr(value: string): Cidr | null {
  const slash = value.lastIndexOf("/");
  const address = slash === -1 ? value : value.slice(0, slash);
  const bytes = ipToBytes(address);
  if (!bytes) return null;
  if (slash === -1) return { bytes, prefix: bytes.length * 8 };
  const prefixPart = value.slice(slash + 1);
  if (!/^\d+$/.test(prefixPart)) return null;
  const prefix = Number(prefixPart);
  return prefix <= bytes.length * 8 ? { bytes, prefix } : null;
}

function matchesCidr(ipBytes: Uint8Array, net: Cidr): boolean {
  if (ipBytes.length !== net.bytes.length) return false;
  let remaining = net.prefix;
  for (let i = 0; i < ipBytes.length && remaining > 0; i++) {
    const take = Math.min(remaining, 8);
    const mask = take === 8 ? 0xff : (0xff << (8 - take)) & 0xff;
    if (((ipBytes[i] ?? 0) & mask) !== ((net.bytes[i] ?? 0) & mask)) return false;
    remaining -= 8;
  }
  return true;
}

/** Whether `ip` is one of the declared proxies (exact IP or in a CIDR). */
export function isTrustedProxy(ip: string, trustedProxies: readonly string[]): boolean {
  const bytes = ipToBytes(ip);
  if (!bytes) return false;
  return trustedProxies.some((entry) => {
    const net = parseCidr(entry);
    return net !== null && matchesCidr(bytes, net);
  });
}

/**
 * Parse TRUSTED_PROXIES. Invalid entries throw: a typo must fail the
 * boot loudly instead of silently leaving every user behind the proxy
 * address (shared per-IP limits) or trusting the wrong range.
 */
export function parseTrustedProxies(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  const entries = value.split(",").map((entry) => entry.trim()).filter(Boolean);
  const invalid = entries.filter((entry) => parseCidr(entry) === null);
  if (invalid.length > 0) {
    throw new Error(
      `TRUSTED_PROXIES contains invalid IP/CIDR entries: ${invalid.join(", ")}. ` +
      "Each entry must be an IP address or CIDR range, e.g. 172.30.0.2 or 10.0.0.0/24.",
    );
  }
  return entries;
}

export function parseTrustProxyHops(value: string | undefined): number {
  if (!value?.trim()) return 0;
  const hops = Number(value.trim());
  if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
    throw new Error("TRUST_PROXY_HOPS must be an integer between 0 and 10.");
  }
  return hops;
}

/** Read the proxy declaration from env; both styles at once is an error. */
export function parseProxyTrust(env: Record<string, string | undefined>): ProxyTrust {
  const trustedProxies = parseTrustedProxies(env.TRUSTED_PROXIES);
  const hops = parseTrustProxyHops(env.TRUST_PROXY_HOPS);
  if (trustedProxies.length > 0 && hops > 0) {
    throw new Error(
      "Set either TRUSTED_PROXIES or TRUST_PROXY_HOPS, not both: " +
      "they are two declarations of the same proxy topology.",
    );
  }
  return { trustedProxies, hops };
}

/**
 * The same declaration in Fastify's `trustProxy` shape. Fastify has no
 * hop-count option, so hops become its trust function: hop 0 is the
 * socket peer, hop 1 the rightmost forwarded entry, and so on —
 * trusting the first `hops` of them makes req.ip the entry left of
 * the appending proxies, exactly like resolveClientIp.
 */
export function fastifyTrustProxy(
  trust: ProxyTrust,
): false | string[] | ((address: string, hop: number) => boolean) {
  if (trust.hops > 0) {
    const hops = trust.hops;
    return (_address, hop) => hop < hops;
  }
  if (trust.trustedProxies.length > 0) return [...trust.trustedProxies];
  return false;
}

function forwardedChain(forwardedFor: string | string[] | undefined): string[] {
  const value = Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor;
  if (!value) return [];
  return value.split(",").map((entry) => entry.trim()).filter(Boolean);
}

/**
 * Resolve the client IP for one request. `remoteAddress` is the socket
 * peer (the proxy, when proxied); `forwardedFor` is the raw
 * X-Forwarded-For header. Always returns an address: the socket peer
 * is the fallback whenever the chain cannot be trusted.
 */
export function resolveClientIp(input: {
  remoteAddress: string | null | undefined;
  forwardedFor?: string | string[] | undefined;
  trust: ProxyTrust;
}): string {
  const remote = normalizeIp(input.remoteAddress) ?? "unknown";
  const chain = forwardedChain(input.forwardedFor);
  if (chain.length === 0) return remote;

  if (input.trust.hops > 0) {
    // chain + socket: the client sits `hops` positions left of the
    // socket. A shorter chain than declared means the leftmost entry
    // is the best available answer; a malformed entry means the chain
    // was not produced by the declared proxies, so trust nothing.
    const index = Math.max(chain.length - input.trust.hops, 0);
    return normalizeIp(chain[index]) ?? remote;
  }

  if (input.trust.trustedProxies.length === 0) return remote;
  // The header only means something when the socket peer is a declared
  // proxy. Anyone else could have written it themselves.
  if (!isTrustedProxy(remote, input.trust.trustedProxies)) return remote;
  for (let i = chain.length - 1; i >= 0; i--) {
    const entry = normalizeIp(chain[i]);
    if (!entry) return remote; // broken chain: fall back to the proxy
    if (isTrustedProxy(entry, input.trust.trustedProxies)) continue;
    return entry;
  }
  // Every hop is a declared proxy: the leftmost entry is the closest
  // thing to a client (e.g. a health check through the proxy chain).
  return normalizeIp(chain[0]) ?? remote;
}

/**
 * Limiter key for an IP: IPv6 addresses are collapsed to their /64 so
 * rotating addresses inside one subscriber subnet does not reset a
 * budget (Better Auth does the same for its own limiter).
 */
export function rateLimitIpKey(ip: string): string {
  const normalized = normalizeIp(ip);
  if (!normalized || isIP(normalized) === 4) return normalized ?? ip;
  const groups = expandIpv6(normalized);
  if (!groups) return normalized;
  return `${groups.slice(0, 4).join(":")}::/64`;
}
