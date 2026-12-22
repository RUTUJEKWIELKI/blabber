import assert from "node:assert/strict";
import { test } from "node:test";

import {
  fastifyTrustProxy,
  isTrustedProxy,
  normalizeIp,
  parseProxyTrust,
  parseTrustedProxies,
  rateLimitIpKey,
  resolveClientIp,
  type ProxyTrust,
} from "./client-ip";

const caddy: ProxyTrust = { trustedProxies: ["172.30.0.2"], hops: 0 };
const none: ProxyTrust = { trustedProxies: [], hops: 0 };

test("without a declared proxy the forwarded header is ignored (spoof-proof default)", () => {
  assert.equal(
    resolveClientIp({ remoteAddress: "203.0.113.9", forwardedFor: "198.51.100.1", trust: none }),
    "203.0.113.9",
  );
  assert.equal(
    resolveClientIp({ remoteAddress: "172.30.0.2", forwardedFor: "198.51.100.1", trust: none }),
    "172.30.0.2",
  );
});

test("single forwarded value behind the declared proxy is the client", () => {
  assert.equal(
    resolveClientIp({ remoteAddress: "172.30.0.2", forwardedFor: "198.51.100.1", trust: caddy }),
    "198.51.100.1",
  );
});

test("a spoofed prefix in the chain is skipped: the proxy-appended address wins", () => {
  // The client sent X-Forwarded-For: 192.0.2.66 and Caddy appended the
  // real peer, so the chain arriving at the API is spoof,real.
  assert.equal(
    resolveClientIp({
      remoteAddress: "172.30.0.2",
      forwardedFor: "192.0.2.66, 198.51.100.1",
      trust: caddy,
    }),
    "198.51.100.1",
  );
});

test("a direct caller cannot forge a chain ending in the proxy address", () => {
  assert.equal(
    resolveClientIp({
      remoteAddress: "203.0.113.9",
      forwardedFor: "198.51.100.1, 172.30.0.2",
      trust: caddy,
    }),
    "203.0.113.9",
  );
});

test("trusted hops in the chain are walked past, untrusted ones stop the walk", () => {
  const trust: ProxyTrust = { trustedProxies: ["172.30.0.0/24", "10.0.0.5"], hops: 0 };
  assert.equal(
    resolveClientIp({
      remoteAddress: "172.30.0.2",
      forwardedFor: "198.51.100.1, 10.0.0.5, 172.30.0.9",
      trust,
    }),
    "198.51.100.1",
  );
  // An untrusted middle hop is the client as far as we can prove: the
  // entries left of it were written by parties we do not trust.
  assert.equal(
    resolveClientIp({
      remoteAddress: "172.30.0.2",
      forwardedFor: "192.0.2.66, 198.51.100.1, 172.30.0.9",
      trust,
    }),
    "198.51.100.1",
  );
});

test("all-trusted chain and malformed chain fall back deterministically", () => {
  assert.equal(
    resolveClientIp({ remoteAddress: "172.30.0.2", forwardedFor: "172.30.0.2", trust: caddy }),
    "172.30.0.2",
  );
  assert.equal(
    resolveClientIp({ remoteAddress: "172.30.0.2", forwardedFor: "not-an-ip", trust: caddy }),
    "172.30.0.2",
  );
  assert.equal(
    resolveClientIp({ remoteAddress: "172.30.0.2", forwardedFor: undefined, trust: caddy }),
    "172.30.0.2",
  );
  assert.equal(resolveClientIp({ remoteAddress: undefined, trust: caddy }), "unknown");
});

test("IPv6 clients, mapped addresses and CIDR ranges", () => {
  const trust: ProxyTrust = { trustedProxies: ["fd00::/8"], hops: 0 };
  assert.equal(
    resolveClientIp({ remoteAddress: "fd00::2", forwardedFor: "2001:db8::1", trust }),
    "2001:db8::1",
  );
  assert.equal(normalizeIp("::ffff:192.0.2.1"), "192.0.2.1");
  assert.equal(normalizeIp("[2001:DB8::1]"), "2001:db8::1");
  assert.equal(normalizeIp("fe80::1%eth0"), "fe80::1");
  assert.equal(normalizeIp("example.com"), null);
  assert.equal(isTrustedProxy("172.30.0.2", ["172.30.0.0/24"]), true);
  assert.equal(isTrustedProxy("172.31.0.2", ["172.30.0.0/24"]), false);
  // A v4 address never matches a v6 range and vice versa.
  assert.equal(isTrustedProxy("172.30.0.2", ["fd00::/8"]), false);
});

test("hop-count declaration picks the entry left of the appending proxies", () => {
  const one: ProxyTrust = { trustedProxies: [], hops: 1 };
  assert.equal(
    resolveClientIp({ remoteAddress: "10.0.0.1", forwardedFor: "198.51.100.1", trust: one }),
    "198.51.100.1",
  );
  // Spoofed prefix: the single appending proxy added the real peer last.
  assert.equal(
    resolveClientIp({ remoteAddress: "10.0.0.1", forwardedFor: "192.0.2.66, 198.51.100.1", trust: one }),
    "198.51.100.1",
  );
  const two: ProxyTrust = { trustedProxies: [], hops: 2 };
  assert.equal(
    resolveClientIp({ remoteAddress: "10.0.0.1", forwardedFor: "198.51.100.1, 10.0.0.9", trust: two }),
    "198.51.100.1",
  );
  // Shorter chain than declared: leftmost entry, never a crash.
  assert.equal(
    resolveClientIp({ remoteAddress: "10.0.0.1", forwardedFor: "198.51.100.1", trust: two }),
    "198.51.100.1",
  );
  assert.equal(
    resolveClientIp({ remoteAddress: "10.0.0.1", forwardedFor: "garbage", trust: one }),
    "10.0.0.1",
  );
});

test("env parsing validates entries and rejects both styles at once", () => {
  assert.deepEqual(parseTrustedProxies(undefined), []);
  assert.deepEqual(parseTrustedProxies(" 172.30.0.2, 10.0.0.0/24 "), ["172.30.0.2", "10.0.0.0/24"]);
  assert.throws(() => parseTrustedProxies("caddy"), /TRUSTED_PROXIES/);
  assert.throws(() => parseTrustedProxies("10.0.0.0/33"), /TRUSTED_PROXIES/);
  assert.throws(() => parseProxyTrust({ TRUST_PROXY_HOPS: "1.5" }), /TRUST_PROXY_HOPS/);
  assert.throws(
    () => parseProxyTrust({ TRUSTED_PROXIES: "172.30.0.2", TRUST_PROXY_HOPS: "1" }),
    /not both/,
  );
  assert.deepEqual(parseProxyTrust({}), { trustedProxies: [], hops: 0 });
});

test("fastify trustProxy mirrors the declaration", () => {
  assert.equal(fastifyTrustProxy(none), false);
  assert.deepEqual(fastifyTrustProxy(caddy), ["172.30.0.2"]);
  const oneHop = fastifyTrustProxy({ trustedProxies: [], hops: 1 });
  assert.equal(typeof oneHop, "function");
  if (typeof oneHop === "function") {
    assert.equal(oneHop("10.0.0.1", 0), true); // socket peer = the proxy
    assert.equal(oneHop("198.51.100.1", 1), false); // client entry
  }
});

test("IPv6 limiter keys collapse to the /64", () => {
  assert.equal(rateLimitIpKey("2001:db8:1:2:3:4:5:6"), "2001:0db8:0001:0002::/64");
  assert.equal(rateLimitIpKey("2001:db8:1:2:ffff::1"), "2001:0db8:0001:0002::/64");
  assert.equal(rateLimitIpKey("192.0.2.1"), "192.0.2.1");
  assert.equal(rateLimitIpKey("::ffff:192.0.2.1"), "192.0.2.1");
});
