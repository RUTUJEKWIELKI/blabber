import { redirect } from "@tanstack/react-router";

/** This is a document boundary, not a path-based authorization decision.
 * CSP and service-worker control belong to the loaded document and cannot be
 * changed by the SPA rewriting its URL. Keep the original pathname immutable. */
export const secureDocumentPath = (pathname: string) => pathname === "/secure-messages";
const originalDocumentPath = typeof window === "undefined" ? "" : window.location.pathname;
export const secureDocumentLoaded = () => secureDocumentPath(originalDocumentPath);

// A server can normalize an encoded name, trailing slash or case variant
// before matching CSP headers. Never assume that such a document is ordinary.
// Aliases are intentionally NOT eligible for the exact native entry path.
function documentClass(pathname: string): "secure" | "secure-alias" | "ordinary" {
  if (secureDocumentPath(pathname)) return "secure";
  let normalized = pathname;
  for (let i=0;i<3;i++) {
    try {const decoded=decodeURIComponent(normalized);if(decoded===normalized)break;normalized=decoded;} catch {break;}
  }
  normalized=normalized.toLowerCase().replace(/\\/g,"/").replace(/\/{2,}/g,"/");
  try {normalized=new URL(normalized,"https://document-boundary.invalid").pathname;} catch {/* classify original normalized path */}
  return /^\/secure-messages(?:\/|$)/.test(normalized) ? "secure-alias" : "ordinary";
}
/** A persistent shell belongs only to ordinary documents. While a document
 * hand-off is pending, neither the leaving nor entering secure page may host
 * ordinary chat drafts, notifications, or active call overlays. */
export function isolateWorkspaceForDocument(pathname: string, fromDocument = originalDocumentPath): boolean {
  return documentClass(fromDocument) !== "ordinary" || documentClass(pathname) !== "ordinary";
}
export function secureDocumentRedirect(fromDocument: string, pathname: string, href: string): string | null {
  if (documentClass(fromDocument) === documentClass(pathname)) return null;
  const fallback = documentClass(pathname)!=="ordinary" ? "/secure-messages?native=invalid" : "/messages";
  try {
    const base = "https://document-boundary.invalid";
    const url = new URL(href, base);
    if (!href.startsWith("/") || href.startsWith("//") || url.origin !== base || url.pathname !== pathname) return fallback;
    return url.pathname + url.search + url.hash;
  } catch { return fallback; }
}
export function enforceSecureDocumentBoundary({location,cause}: {location:{pathname:string;href:string};cause:string}, fromDocument=originalDocumentPath) {
  const href=secureDocumentRedirect(fromDocument,location.pathname,location.href);
  if (!href) return;
  // Cancel a cross-document preload without any direct location assignment.
  // TanStack intentionally does not follow reloadDocument redirects while
  // preloading. The actual click reruns this guard and gets the new document.
  if (cause === "preload") throw redirect({href,reloadDocument:true});
  throw redirect({href,reloadDocument:true,replace:true});
}
