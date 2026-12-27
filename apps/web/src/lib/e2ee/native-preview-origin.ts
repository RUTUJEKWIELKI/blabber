import { ENCRYPTION_SETTINGS_PATH, SECURE_THREAD_DOCUMENT_PATH } from "./secure-paths";

/** Canonical deployment origin, not an arbitrary HTTPS host or preview alias.
 * The build additionally pins this exact value to Vercel's VERCEL_URL. */
export function exactNativePreviewOrigin(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 255) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.origin !== raw || url.port || url.username || url.password ||
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/.test(url.hostname)) return null;
    return url.origin;
  } catch { return null; }
}

// Do not accept the apex, provider-generated URLs, another tenant or an
// alternate HTTPS spelling for production. An explicit build-time assertion
// must equal this reviewed origin; neither runtime input nor env may widen it.
export const NATIVE_PRODUCTION_ORIGIN = "https://www.incommon.rocks";
export const exactNativeProductionOrigin = (raw: unknown): string | null =>
  raw === NATIVE_PRODUCTION_ORIGIN ? NATIVE_PRODUCTION_ORIGIN : null;

export const NATIVE_PREVIEW_DOCUMENT_PATH = SECURE_THREAD_DOCUMENT_PATH;

/** A History API navigation cannot acquire a new document CSP. Both the
 * actual document request and current route must be on the scoped origin. */
export function freshNativePreviewDocument(origin: string, pathname: string, initialDocumentUrl: unknown): boolean {
  return freshNativeHostedDocument(exactNativePreviewOrigin(origin),pathname,initialDocumentUrl);
}

export function freshNativeProductionDocument(origin: string, pathname: string, initialDocumentUrl: unknown): boolean {
  return freshNativeHostedDocument(exactNativeProductionOrigin(origin),pathname,initialDocumentUrl,true);
}

function freshNativeHostedDocument(origin: string | null, pathname: string, initialDocumentUrl: unknown, allowAccountSettings = false): boolean {
  const known = pathname === NATIVE_PREVIEW_DOCUMENT_PATH || (allowAccountSettings && pathname === ENCRYPTION_SETTINGS_PATH);
  if (!origin || !known || typeof initialDocumentUrl !== "string") return false;
  try {
    const initial = new URL(initialDocumentUrl);
    return initial.origin === origin && initial.pathname === pathname &&
      (pathname !== ENCRYPTION_SETTINGS_PATH || (!initial.search && (!initial.hash || initial.hash === "#native-history-archive"))) &&
      !initial.username && !initial.password && initial.protocol === "https:";
  } catch { return false; }
}
