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

export const NATIVE_PREVIEW_DOCUMENT_PATH = "/secure-messages";

/** A History API navigation cannot acquire a new document CSP. Both the
 * actual document request and current route must be on the scoped origin. */
export function freshNativePreviewDocument(origin: string, pathname: string, initialDocumentUrl: unknown): boolean {
  if (!exactNativePreviewOrigin(origin) || pathname !== NATIVE_PREVIEW_DOCUMENT_PATH || typeof initialDocumentUrl !== "string") return false;
  try {
    const initial = new URL(initialDocumentUrl);
    return initial.origin === origin && initial.pathname === NATIVE_PREVIEW_DOCUMENT_PATH &&
      !initial.username && !initial.password && initial.protocol === "https:";
  } catch { return false; }
}
