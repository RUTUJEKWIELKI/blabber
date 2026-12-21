// Pure URL classification, not a remote-content scanner. Neither the browser nor
// the server requests a destination to decide whether to display a listing.
const firstParty = ["incommon.rocks"];
const specialTlds = new Set(["localhost", "local", "internal", "intranet", "lan", "home", "corp", "test", "invalid", "example", "onion", "arpa", "alt", "localdomain"]);
const domainLabel = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const specialDomains = ["example.com", "example.net", "example.org", "nip.io", "sslip.io", "localtest.me", "lvh.me"];
// Reject well-known redirect-only services. This is not a reputation service
// and does not guarantee that another external destination won't redirect.
const redirectors = ["bit.ly", "tinyurl.com", "t.co", "goo.gl", "is.gd", "cutt.ly", "rebrand.ly", "shorturl.at", "buff.ly", "linktr.ee", "lnk.to"];
const hostUnder = (host: string, parent: string) => host === parent || host.endsWith("." + parent);

/** Never publish recognisable Incommon bot credentials pasted into listing fields. */
export function hasGameListingCredential(value: string) {
  const pattern = /(?:ibot_|ibdm_)[a-z0-9_-]{43,}/i;
  if (pattern.test(value)) return true;
  try { return pattern.test(decodeURIComponent(value)); } catch { return false; }
}

export function externalGameDestination(raw: string, trustedOrigins: readonly string[] = []): { url: string; host: string } | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text.length > 512 || hasGameListingCredential(text) || /[\s\\?#\p{Cc}\p{Cf}]/u.test(text)) return null;
  const authority = /^https:\/\/([^/]+)/i.exec(text)?.[1];
  // Reject ambiguous forms rather than relying on the browser to repair them.
  if (!authority || !/^[a-z0-9.-]+(?::443)?$/i.test(authority)) return null;
  try {
    const target = new URL(text);
    const host = target.hostname.toLowerCase();
    const labels = host.split(".");
    const tld = labels[labels.length - 1] ?? "";
    if (target.protocol !== "https:" || target.port || target.username || target.password ||
      host.length > 253 || labels.length < 2 || !labels.every(label => domainLabel.test(label)) ||
      !/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld) || specialTlds.has(tld) ||
      [...firstParty, ...specialDomains, ...redirectors].some(domain => hostUnder(host, domain))) return null;
    for (const origin of trustedOrigins) {
      if (!origin) continue;
      let own: string;
      try { own = new URL(origin).hostname.toLowerCase().replace(/\.$/, ""); }
      catch { continue; }
      // A www alias commonly shares auth infrastructure with its apex.
      if (own && (hostUnder(host, own.replace(/^www\./, "")) || hostUnder(own, host))) return null;
    }
    const url = target.href;
    if (url.length > 512) return null;
    return { url, host };
  } catch { return null; }
}
